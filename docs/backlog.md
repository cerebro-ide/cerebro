# Backlog

Work to do, tracked here rather than in GitHub issues, which are for other people's reports (Ido,
2026-10-26). An item goes when it's done; the stages and their order are in `decisions.md` ("A
basic IDE before git and agent management").

## Phase 1: what's left

Ido (2026-12-17): "let's work now on what we're sure about, keep anything else until the end and
then decide about it" (decision "Phase 1's end"). Phase 1 is this list, in no set order:

- AI sessions in a side panel, each session a tab: designed with Ido first ("Several Claude
  sessions, as tabs", below);
- a release: the installer is made (decision "The installer"); left, marksman with it (below);
- the known gaps that get in the way of daily use ("Known gaps", below).

Everything else in this file, and every decision's Not yet list, waits for the end of phase 1,
when Ido decides about each. Paste from History, half built, is parked on
`feat/paste-from-history`.

## To fix soon

### The project's files under a virtual root, with scratch and external files

From Ido (2026-11-14): "the project files in intellij are under a product virtual "directory" -
that opens the door to a few things, like something to select for search within all the project
files, and having files which aren't part of the project like scratch files and external files -
that's missing and should be implemented as well". IntelliJ's Project view lists the project's
content under its own node, beside Scratches and Consoles and External Libraries; Find in Files
can then be scoped to the whole project from it. Done: the worktree's folder at the tree's top
(decision "The project tree"), and Scratches and Consoles with New Scratch File (decision
"Scratch files"). Left: "external files", which needs Ido's word on what it means here: IntelliJ's
External Libraries (for WebStorm, Node's own declarations and a project's `@types`), or files
opened from outside the project.

### Several Claude sessions, as tabs (phase 1; approved 2026-12-18)

Raised by Ido (2026-10-26): IntelliJ lets several Claude Code sessions open as tabs. Ido: "that's
something we can get to designing a bit later on". It needs a design before it's built; the
Terminal tool window's tabs (decision "Several terminals") are the pieces to reuse.

Ido (2026-11-23): WebStorm 2026.3 brought big changes to its AI features: sessions now run as
tabs, not in a terminal, and a new panel manages the sessions. "That's a good idea." To look at
when this is designed.

Ido (2026-12-17): "I don't want to copy it 1 to 1, but I do want to have something similar in
phase 1 as well" (decision "Phase 1's end").

Ido (2026-12-18), from using WebStorm's day to day: "there's one major issue with it, and a few
minor ones". In his words:

- **Tabs that stay:** "since sessions are considered the same as tabs, each branch keeps it's own
  list of tabs/sessions... that's horrible. Imagine I have 5 sessions open at the same time, as I
  usually do - moving between worktrees or branches would close them all each time and force me to
  reopen them. We need to be able to configure tabs as sticky, and apply it by default to agent
  sessions tabs."
- **Following the session's worktree:** "similar to how the projects panel has a button/icon for
  automatically "following" the active tab/file and selecting it at the pannel, I think we need
  something like that for sessions and worktree. Currently I park at the main repo and each
  session works on a worktree, but that means that I don't really have visibility into what it
  does [...] What I want is a button to enable for the worktree to change automatically when I
  switch between sessions, so I have see its file, the side panel for git changes, local history,
  etc... it should be enabled by default, but the user could easily disable it".
- "the prompts each sessions recorded, as we have today, when clicking a prompt take me to the
  exact location in the chat";
- "an HTML render of the chat, simialr Claude's web app, with the ability to switch between the
  two just like we can switch between markdown and preview";
- "Indicator of background running tasks on the session and required input, similar to how
  intellij currently does it".

#### What WebStorm 2026.3 has (read from JetBrains' docs, 2026-12-18)

Its sessions come from JetBrains Air, bundled in WebStorm (help pages "Agents in WebStorm" and
Air's "Manage sessions", "Start a session", "Interact with the agent"):

- **The Agent Sessions tool window** (Alt+2): sessions as a tree, the latest first, each named
  from its first prompt, with its agent's icon, when it was last active, and whether it's running
  or waiting for input. Group By Date, Status, Unread or Project (the project and worktree);
  filters for In Progress, Needs Input, Unread and Draft; Active, Archived or All. Toolbar: New
  Session, Search Sessions (the conversations' text), Filter and View Options. A session's menu:
  Mark Read or Unread, Pin, Color Label, Rename, Archive, Delete, Export Chat as Markdown.
- **Each session is an editor tab** ("Agent Session View") by default, or shown in the tool window
  (a setting). A pinned session's tab can't be closed or moved. A session runs as a chat, or in a
  terminal.
- **Worktrees:** a session can start in a new worktree of its own (`~/.air/worktrees`); marking it
  done saves and removes the worktree, and opening it again restores it. The docs say nothing of a
  session's tabs when the branch or project changes, and have no "follow" between sessions and
  worktrees.
- **Indicators:** Agent Activity counts (waiting for input or review, processing, recently done) in
  the window's header or the main toolbar. Nothing on the status bar or the tabs is documented.
- **In a chat:** prompt history (Up), Find in Chat, bookmarks on a message, and the Structure tool
  window as the session's outline (its prompts, commands and files edited).

#### What Cerebro has (read from the code, 2026-12-18)

- One `claude` per worktree, in the Claude tool window, kept by the key `claude:<worktree>`; its
  status from Claude Code's hooks shows as a dot on the environment tab and in the status bar
  (`agents.tsx`, decision "Agent status and resuming"). Its session id is kept per worktree in the
  page's storage, for `--resume`.
- Each environment (a worktree) has its own editor area; the tool windows show the active one's
  worktree. A checkout doesn't change the editor's tabs: Cerebro has nothing like IntelliJ's
  workspace kept per branch.
- Agent Changes lists each turn with its prompt, per worktree, whichever session it came from.

#### Proposal (Claude's; Ido approved it, 2026-12-18, with one correction)

Sessions belong to the project, not to a worktree, and each knows where it's working now.

1. **Sessions, many per project** (the host's part and the tool window's list built 2026-12-22:
   decision "Agent sessions"). A session is Claude Code's session: its id, a name (its first
   prompt until renamed), and the worktree it's in. Where it is comes from the hooks, whose input
   carries the session's `cwd` (a claim, from Claude Code's hooks reference; to measure), so a
   session started in the main checkout that moves into a worktree is seen there. Kept by the host
   (the plan's session database), not in the page's storage, so they survive a restart and resume.
2. **The Agent Sessions tool window** on the left stripe: the project's sessions, the latest
   first, not grouped (Ido, 2026-12-18: "it shouldn't be grouped by work tree, as by default every
   work tree would have only a single session, so grouping doesn't make a lot of sense"). Groups
   are the user's own (Ido, the same day: "users should be able to create their own groups, move
   sessions to the groups, and then expand and collapse those groups and rearrange them however
   they see fit"). Grouping by status "could be a nice feature. Some people might like it, like
   knowing what's active, what's not, and what's waiting for a response": an option in View
   Options, off by default (built 2026-12-22: decision "Agent sessions"). Each row: status, name, worktree
   and branch, when last active. Expanded, a session lists its prompts (built 2026-12-22: decision
   "Agent sessions"); clicking one opens the session's Chat at that prompt (built 2026-12-22). Toolbar: New Session (in the active worktree, and in the selected group),
   the follow toggle (4), View Options. Menu: Open, Rename, End Session, Resume. Agent Changes stays
   as it is, and learns which session a turn came from (the backlog's "Agent Changes, aware of
   several sessions").
3. **Sticky tabs** (any tab's part built 2026-12-22: decision "Tabs kept open when switching";
   sessions' tabs, kept by default, built the same day with New Session: decision "Agent sessions"). A tab can be made sticky (its menu: "Keep in Every Worktree", wording open): it
   shows in every environment's editor area, at the start of the row, as the same view, so
   switching worktrees (or checking out a branch) never closes it. A session's tab is sticky by
   default; the menu turns it off. Any tab can be sticky, and only sessions' are by default (Ido,
   2026-12-18: "Every tab should be able to be sticky, not just session tabs, but only session tabs
   should be sticky by default"). A file's tab keeps its own worktree's file and says which. Terminals already reattach by key, so moving the view loses nothing.
4. **Follow the session's worktree** (built 2026-12-22, as Follow Session: decision "Agent sessions") ("Switch Worktree with Session", wording open): a toggle in
   the Agent Sessions window's toolbar, on by default, as the Project view's Always Select Opened
   File. While on, showing a session's tab makes its worktree the active environment (opening it if
   it isn't open), so the Project view, Commit, Local History and Agent Changes show what it's
   doing; with sticky tabs, the other sessions' tabs stay. If the session moves to another worktree
   while shown, the window moves with it. Off, nothing switches.
5. **Two views of a session** (both, and Chat's prompt field, built 2026-12-22, but its popup:
   decision "Agent sessions"), switched by buttons at the tab row's end as a Markdown file's Editor
   and Preview: **Terminal**, as today, and **Chat**, the conversation rendered as HTML (prompts,
   replies as Markdown, tool calls folded), from Claude Code's transcript (a JSONL file per session
   under `~/.claude/projects/`: a claim, to read and measure). Chat isn't read-only: it has a
   prompt field as Claude's web app has it (Ido, 2026-12-18: "exactly the same way that it appears
   on Claude web interface"), with its popup of the context's use broken down, the model chosen
   there, the effort (low, medium, high), and the usage limits, as the web app shows them. What
   Claude Code gives for each (its `/context`, `/model`, effort and `/usage`, through the same
   process) is to be measured. A prompt clicked in the tool window
   opens Chat at it; Terminal can't be placed at a prompt reliably (its buffer is the last 256 KB).
6. **Indicators,** as IntelliJ's (built 2026-12-22, the background tasks' count without subagents
   and Monitor: decision "Agent sessions"): on a session's tab and row, its status (working, needs input,
   done and not yet seen) and the count of its background tasks; on the status bar, a widget with
   the counts ("2 working · 1 needs input") whose popup lists them; a balloon when a session not
   shown needs input or finishes. Background tasks from hooks or the transcript: which ones say so
   is to be measured.

Ido (2026-12-18), on what was still open:

- **Names:** "It's not just worktrees, it's branches too": the sticky tab's and the follow toggle's
  names can't speak of worktrees alone. Agreed the same day: the tab's menu item "Keep Open When
  Switching", and the toggle "Follow Session".
- **Groups** (built 2026-12-22: decision "Agent sessions"): moved by drag and drop and from a menu, both; a session is in one group at most;
  "sessions are created within the selected group, unless no group is selected then they are ungrouped".
- **Agreed:** grouping by status as a View Options choice, off by default; sticky tabs first in the
  tab row; the status bar widget with the counts; a balloon when a session not shown needs input or
  finishes.
- **No "New Session in a new worktree":** "the session should create the worktree, not us". New
  Session starts in the active worktree; a session makes its own worktree (Claude Code's
  EnterWorktree or `--worktree`), and Cerebro follows it there (measured below).
- **The Chat view:** "EXACTLY LIKE CLAUDE'S WEB APP": tool calls folded, as the web app has them.
- Build order: his to leave to Claude.
- **The popup without the breakdown** (Ido, 2026-12-18, after the measurements below): "have the
  simple available data without the breakdown, and we can review it again in the future". It
  shows the status line's data: the model, the effort, the context's use (tokens and percentage)
  and the limits. The breakdown by category is only `/context`'s, which shows in the session if
  run there; a separate `claude -p /context` in its folder would estimate it with nothing left
  behind (no transcript from those runs, measured): to review later.
  Built (2026-12-22) below Chat's field from the hooks and the transcript, without the limits: Ido,
  "Don't override the users status line", the only place they're given (decision "Agent
  sessions").

#### Measured (2026-12-18, Claude Code 2.1.353, on a throwaway repository)

- **Where a session is:** each hook's input has the session's `cwd`. A Bash `cd` into a worktree
  outside the project doesn't move the session: Claude Code puts the shell back in the project
  folder, and `cwd` stays the same. A session that enters a worktree with Claude Code's own
  EnterWorktree tool (made at `.claude/worktrees/<name>`, on branch `worktree-<name>`) moves:
  every hook from that tool's PostToolUse on gives the worktree as `cwd`. A branch checked out in
  place changes no `cwd`; the transcript's `gitBranch` gives it, from the next entry on.
- **The transcript:** a JSONL file per session under `~/.claude/projects/<the folder, encoded>/`,
  its path in every hook's input (`transcript_path`). Its entries: `user`, `assistant` (with
  `message.content` of `text`, `thinking` and `tool_use` parts, `message.usage`, `effort`), the
  tool results as `user` entries, `attachment`, `system`, `last-prompt`, `pr-link`; each with
  `cwd`, `gitBranch`, `timestamp`, `uuid` and `parentUuid`. Entering a worktree moves the session's
  file to the worktree's own folder there: it's found by the session's id, not a path kept from
  before.
- **The prompt's popup:** Claude Code's status line command is given, at each update, a JSON with
  the `model` (id and name), `effort.level`, `context_window` (tokens in and out, the window's
  size, `used_percentage`), `rate_limits` (the 5-hour and 7-day windows' `used_percentage` and
  `resets_at`), the cost, and `prompt_cache`: live, for each session, with nothing written to it.
  The context's breakdown by category (system prompt, tools, skills, messages, free space, the
  autocompact buffer) is `/context`'s alone; run on a session (`claude -p --resume <id>
  /context`), it adds 13 entries to that session's transcript, so it's not to be run beside a live
  one. `/usage` gives the same limits as text. Hooks' inputs also carry `model`, `effort` and the
  window's size.
- **Background tasks:** no hook of their own. One starts in a PostToolUse whose `tool_input` has
  `run_in_background: true`, its `tool_response` giving `backgroundTaskId` and its output's path;
  it ends with a `<task-notification>` (its id and status) that comes in as a UserPromptSubmit's
  `prompt`, and in the transcript. Subagents and Monitor not measured yet.

Ido (2026-12-18): "My only correction is that it shouldn't be grouped by work tree"; his answers
on sticky tabs, the Chat view's prompt and groups are in 2, 3 and 5.

### Features from Orca (phase 2)

Ido (2026-11-23): "I like some of the features in https://orca.dev/ - we should look into
integrating some of them into our IDE". Which ones isn't chosen yet: to look into, with Ido.
Ido (2026-12-17): "for phase 2, orca is a great inspiration for the AI feature we'd like to
support".

### Agent Changes, aware of several sessions

From Ido (2026-11-03), on the Agent Changes tool window: "we could have multiple sessions per
project/worktree and so the changes window needs to be aware of this". Not to work on now. Turns
are listed per worktree, whichever session they came from; with several Claude sessions as tabs
(above), the window needs to tell them apart.

### Marksman with the installer (phase 1; needs Ido's word)

Markdown's language server (the plan's), which Ido wants with the installer (2026-12-22: "yes"). Ruff
and shfmt came with it (decision "Formatters with the installer"); marksman isn't on npm or PyPI,
conda's build needs .NET installed (measured), and its own builds are on GitHub alone, their size
and dates not looked at yet. To choose: those, pinned by hash, or Microsoft's
`vscode-markdown-languageservice` from npm, in Cerebro's own server (`web.ts`), as JSON, CSS and
HTML have theirs.

### Swap Branches in Show Diff with Working Tree (proposed: a reshaping, for Ido's word)

IntelliJ's link after the window's label (`CompareBranchesDiffPanel.swapSides`): a saved setting
(`DvcsCompareSettings`) that turns the label round ("Difference between files in feature and
current working tree on main:") and each change's sides. A diff tab can't show the working tree on
its left yet: its `Range` is a ref against a ref, or against the working tree on the right. Swapping
needs the range, the tab id's encoding, the Diff view's sides (titles, the editable one) and the
diff window's parameters to carry which side is which. Proposed before doing it, as it reshapes the
diff's model for one link (CLAUDE.md).

### A popup that holds controls (proposed: a reshaping, for Ido's word)

IntelliJ shows some choosers as popups with controls of their own, at the caret: Toggle Bookmark
Mnemonic's grid and description field (`BookmarkTypeChooser`), say, and Go to Mnemonic's tree,
centred, with no search field. Cerebro's popups are lists (the picker, the Switcher), each drawing
its own frame, so the mnemonic chooser is a dialog with OK and Cancel for now, and Go to Mnemonic
the picker at the top (decision "Bookmarks"). The Keymap page's Find Actions by Shortcut waits on it
too (found 2026-11-16): IntelliJ's opens a Find Shortcut popup under the search field
(`ShortcutFilteringPanel`, read from its source), a stroke field, Second stroke and its field, and
a mouse pad, the list filtered as a shortcut is pressed, which a modal dialog would hide. A popup
shell they'd share, with a title, a place and
the focus handled once, taking any content, would let it be IntelliJ's popup. Proposed before
doing it, as it reshapes the picker and the Switcher (CLAUDE.md).

### Scripts changed on disk, for bash-language-server (proposed: a special case, for Ido's word)

bash-language-server 5.8.1 doesn't take `workspace/didChangeWatchedFiles` (measured 2026-11-15;
decision "Language servers, first part"): a script changed or made on disk after it starts isn't
seen until it's restarted, so usages miss them. Opening each changed script in it and closing it
again would give it the text (its `onDidClose` keeps what it analysed: read from its code, not
measured). It's a special case for one server, so it's proposed before it's done.

### Several rows selected in a tree: the rest of the actions

Ido approved it (2026-11-23); `ui-tree` takes several rows, and the Commit window's Show Diff,
Rollback, Shelve and Space and the Project view's Delete take them all (decision "Several rows
selected in a tree"), and so do its Cut, Copy and Paste, the shelf's Unshelve and Delete, and the
Commit window's and Agent Changes' Jump to Source, a commit's files' Revert and Cherry-Pick
Selected Changes, and Enter in the Project view, Structure, the
hierarchies, Problems and the Find window.
In the Log, Copy Revision Number takes them all, and the actions for one commit are off with
several; Cherry-Pick, Revert and Drop take them all, and Squash Commits makes them one. Left: the other
trees' actions.

Rollback in Agent Changes (for Ido's word, 2026-12-04): the window has no Rollback at all (its menu
is Show Diff, Jump to Source and Refresh), and the Commit window's leaves turns' files out. Rolling
back an agent's turn, or its files, would be a new action, which WebStorm hasn't.

Agent Changes' Show Diff with files of several turns selected goes through the first one's turn's
alone (2026-11-29): the diff window's chain is a list of paths, all shown against one range.
Through every turn's needs each entry to carry its range: the chain is typed as paths in about 15
places (the Log, the shelf, branches, Compare Branches, the app's IPC), so it's proposed first, as
a reshaping (CLAUDE.md).

### The Log commit menu's branch and tag submenus (proposed: a reshaping, for Ido's word)

Found 2026-12-04, for the Log decision's Not yet. IntelliJ's commit menu has a submenu for each
branch and tag on the commit, other than the current branch: "Branch 'feature'" with that branch's
actions (as the branches popup's), "Tag 'v1'" with the tag's, the branches under one "Branches"
submenu past two, the tags under "Tags" past one; with no branch on it, Rebase onto the commit
instead (`GitLogBranchOperationsActionGroup`, `MAX_BRANCH_GROUPS` 2, `MAX_TAG_GROUPS` 1, read from
its source). Cerebro's menus are contributed by id, each submenu another menu acting on the same
context (`MenuRegistry`); this needs submenus made from the context, each acting on its own (the
branch's), in `commands` and `ui-menu`: so it's proposed first.

### Group by Directory in the branches popup (proposed: a reshaping, for Ido's word)

Found 2026-12-04, for the Branches decision's Not yet. IntelliJ's popup settings have Group by
Directory after the filter, the branches pane's own action, so one setting groups both
(`Git.Branches.Popup.Settings`'s `git.branches.group.by.directory`, `GitGroupBranchByDirectoryAction`,
read from its source). IntelliJ's popup is a tree; Cerebro's is a searchable list (`openPicker`), so
folders there need the popup built as a tree, with search over it: proposed first.

### The Log's rows read by their hashes (to propose)

Claude's proposal (2026-12-21), with Collapse Linear Branches: the Log reads the whole graph before
its first page, so its pages could always be read by their hashes, from the graph (the host's
`git.commits`), as they are while linear branches are collapsed; `git.log`'s pages by position
would go, and with them two ways of reading the rows. Not done: it reshapes the Log's reading and
its tests (129 of them ask `git.log`), beyond what collapsing needed.

### Polish

- **Icons per file type** in the Project tree (and wherever files are listed: tabs, Go to File,
  Recent Files), as IntelliJ's. From Ido (2026-10-27), with a screenshot of the tree: "missing
  icons per file type - but don't work on the icons now just add it to the list of things to
  polish".

- **In-editor hints, as IntelliJ's inlays** (last in the list): from Ido (2026-11-14), "intellij
  on editor indications, such as usages, type hint, and who authored each definitions are missing
  too - though that should be at the bottom of the backlog". Code vision (usages and authors) is
  done (see the decision); IntelliJ's inlay type hints are left. Both servers offer them
  (`inlayHintProvider`, measured 2026-12-03).

### Two macOS-only e2e failures on #486, cause not found

Seen on 2026-12-04, on #486's macOS e2e job, each once, in successive attempts at the same commit
(a87d740), the other platforms green; neither test touches what #486 changed (Select In's Commit
target).
- `find.test.ts`, "finds and replaces in the open file, with the find bar": the find bar counted
  `1/4` for "Shape" in `src/use.ts`, which has 3; the Find window's test after it then failed
  because the replace hadn't happened. Not seen in the 50 failed runs before it.
- `log.test.ts`, "resets the branch to the commit right-clicked…": Playwright resolved Reset
  Current Branch to Here… in the open `log/commit` menu (at 412, 71 in a 1024×677 window), then
  called it "not visible". The trace's DOM snapshot has the menu open with the item in it; it has
  no screenshots.

The find test failed again on #510's macOS job (2026-12-22, run 50973646312), differently: the
count was right, and the file was saved as `import { Form } from './apeshape';`, an `ape` typed into
the editor before `shape`. That fits "Sh" reaching the find field (3 matches, so the count passed)
and "ape" the editor, though why isn't known. The test now prints the editor's text, each find
field's value and the count when it fails. The log test still should print the menu's bounding box
and the item's; then fix what they show.

## Known gaps

- **The Log's commit menu item "not visible" as it was clicked, once on macOS in CI** (#455, run
  45271665375, 2026-11-23): log.test's "resets the branch to the commit right-clicked" found
  "Reset Current Branch to Here…" but Playwright's forced click said "Element is not visible". The
  trace's DOM snapshot as the click began holds no menu; the one after it, the menu open at the
  row's right-click with the item in it, as the screenshot shows. So the menu was opened, or opened
  again, during the click; why, not found. The same code passed on #456 and #457, and none of the
  60 failed runs before it had this error.
  Seen again on #510's macOS job (2026-12-22, run 50973646312, its third attempt): log.test's
  "shows a file's history up to a commit in a tab of its own" read the History tab's rows' text
  (`On the side`, `First`), then its forced click on the first row said "Element is not visible"
  after scrolling it into view, so the row had no box just then though it was in the DOM. Neither
  sighting touches what its PR changed. Next time: print the row's bounding box, its tool window's
  and whether the History tab's content is the shown one, as the click fails.
- **A kept tab's editor not shown yet missed a change on disk** (measured 2026-11-18, on
  fix/tab-switch-flicker): with every open tab's editor made at once, the host e2e test's
  `shape.ts`, changed on disk and opened from the Commit window, showed its old text until the next
  periodic re-read (its diff about 1,050 ms late, 30 ms on main). Avoided by making a tab's editor
  the first time it's shown, as IntelliJ does; why a made but hidden editor missed it, not found.
  A tab shown once, then hidden, could miss a change the same way: untested.
- **Two hover tooltips at once, in one full e2e run** (2026-11-18, fix/tab-switch-flicker): the
  Ctrl+Q test found `module "./lib"` beside its own; not seen in two more runs, nor in the app
  switching tabs by mouse or Ctrl+Tab with a hover showing (each closed it). The test now looks at
  the shown editor's and, failing, prints each editor's tooltips and whether it's shown.

- **The Markdown preview draws a reference without a definition as a link** (seen 2026-12-22 in the
  app): "Ctrl+[ and Ctrl+]" shows "and Ctrl+" as a link, its brackets gone. CommonMark has
  `[text]` as a link only when the document defines it (`[text]: address`), else as the text it is.
- **Lezer's HTML reads a tag's name without its digits** (`@lezer/html` 1.3.13, `nameChar`,
  measured 2026-11-16): `<h2>` is read as `h`, so its rules for closing an open `<p>` (`closeOnOpen`)
  never match a heading. A heading after a `<p>` left open is the paragraph's child: indented in
  it, folded with it, and moved inside it (IntelliJ's `htmlUnclosed` mover test, kept as expected
  to fail). To report to Lezer, at Ido's word (it's outward-facing).

- **Browser test files that sometimes don't load in a full local run** (2026-11-16, #432's check
  in a worktree, 240 files): four files (playground's `git-log`, `main-app`; ui-editor's `editor`,
  `completions`) failed with "Vitest failed to find the runner" / "the current suite", or "The
  iframe … did not become ready within 60000ms". Rerun alone, all four passed. No container was
  running, and `ip monitor address` showed no change in 20 s, but only after the run, so the
  testing rule's measured cause (Chrome's `ERR_NETWORK_CHANGED`) isn't ruled out. Next time: run
  `ip monitor address` with timestamps through the run, and Chrome's `--log-net-log`.

- **A popup stays open when the focus moves to the editor in code** (measured on macOS in CI,
  #233, run 43315646427, 2026-11-12): language-servers' Python test pressed Ctrl+B again while an
  earlier press could still be answered; one press opened a chooser of walk's definitions, another's
  answer opened lib.py and focused its editor, and the chooser stayed open without the focus, where
  Escape, sent to the body, didn't close it, so every later test failed behind it (as in #228's
  run). The test now waits for each press's answer, or the host's name matches, before pressing
  again. The app's side isn't decided: IntelliJ's choosers close on a click outside and when the
  window is left, as ours. Read from IntelliJ's source (2026-11-16): they don't close when the
  focus moves elsewhere (AbstractPopup's ChildFocusWatcher only marks the popup inactive), but
  every key goes to the open popups first, the topmost first, wherever the focus is
  (IdePopupManager's dispatch stack; a list popup's through PopupDispatcher), and Escape cancels
  one (`AbstractPopup.dispatchKeyEvent`). Ours take keys only through their focused search field
  (`ui-popup`'s `popup.tsx`), so Escape at the body leaves one open. Proposed, for Ido's word (a
  reshaping of `ui-popup`'s keys): keys reach the open popup wherever the focus is, as IntelliJ's.
  Seen again on Windows in CI (#520, 2026-12-22, run 51057485190), without a second press: host.test
  went to a definition with Ctrl+click, then listed usages with Alt+F7, and Escape 16 ms after the
  popup showed didn't close it. It was still open behind Search Everywhere, where the next test
  found four `use.ts` for one (its trace). That the jump's focus on the editor came after the popup
  opened is a claim: the trace doesn't say where the focus was.
- **Double Shift once didn't open Search Everywhere in main-app's Show History test** (CI, #221,
  2026-11-12; not reproduced in six local runs, three at once). Not measured why: double Shift
  wants its second tap within 400 ms of the first (`ModifierTaps`), and the window losing the focus
  forgets taps. The test now prints its taps' times and the window's focus if the popup doesn't
  open.
- **Editing:** see "Not yet" in the decision "Editing and saving".
- **Errors and warnings:** see "Not yet" in the decisions "Errors and warnings in the editor" (the
  Problems window's Project Errors tab and Group by Inspection, shell scripts) and "Quick fixes:
  Alt+Enter" (the bulb, commands, fixes across files).
- **Merge conflicts:** see "Not yet" in the decision "Merge conflicts".
- **The diff viewer:** see "Not yet" in the decision "The diff viewer, as IntelliJ's".
- **The Log's Checkout submenu needs menu items made from the context** (found 2026-11-11, adding
  the Log's commit menu, #182): IntelliJ's lists the commit's branches (then Checkout Revision),
  which change from commit to commit, but `@cerebro-ide/commands`' menus are contributed once and
  a submenu only refers to another menu, so its items can't come from the commit right-clicked.
  It needs a contribution that makes its items from the context (as the Branches popup's lists
  are made today, outside the menus): a change to a shared package, to be proposed before it's
  built. The Git submenu's Add to .gitignore needs it too (2026-11-16): IntelliJ's lists each
  .gitignore in the file's folder or above it.
- **Two read marks for a variable read once** (measured 2026-11-11, #192's macOS e2e, run
  43111846003: "goes to a usage when its mark on the scrollbar is clicked" found two
  `.cerebro-usageMark` without `--write` in `long.ts`, whose `distant` is declared once and read
  once). Why isn't known: that TypeScript's highlights came back empty and the references
  fallback (`highlights` in `lsp.ts`) marked the declaration as read is a claim. The test now
  prints each mark and each usage in the text when it fails. It came back on #403's macOS run
  (2026-11-16, run 43817944365), whose output showed no marks and no editors: it queried the
  document, and the marks are in the editors' shadow roots. It now looks in them too (#406).
  Back on #506's macOS run (2026-12-22, run 50964643136, job 157348031878): `long.ts`'s editor had
  two marks, at 2.4 px and 331.5 px (the declaration and the read at the bottom), both without
  `--write`. So the declaration was marked as read rather than a mark found elsewhere, which fits
  the claim above; why TypeScript's answer differed on that run is still not known.
- **The e2e run's first app start can take over 5 s on macOS and Windows in CI** (measured
  2026-11-11, #179, run 43049756595: `app.test.ts`, the first file, timed out waiting 5 s for the
  window on both, its toolbar showing just then on macOS; the run's other starts took 0.2–0.9 s,
  from their traces). Why isn't known: that it's the OS checking the Electron binary just
  downloaded is a claim. The wait for a window is now 30 s, and a start over 2 s prints how long
  it took. On Linux under xvfb (#202, 2026-11-12), the first launch took 4.9 s and 2.5 s to its
  first window, and showed it (Electron's `ready-to-show`) 1.7 s and 4.6 s after its page loaded;
  later launches, 0.3 s and 50 ms. The tests now wait for the window to show (testing.md).
- **Windows in CI stalls for 5 s and more at times** (#517, job 157676585743, 2026-12-22): the
  app's event loop was held up for 5,164 ms as a page reloaded, which app.test waits 5 s for, so it
  failed. In the same run `git.rebase` took 5.9 s and `history.record` 5.7 and 6.6 s, each in
  another process; `history.record` took 10.2 s in #515's (job 157588857527), whose pushes all
  failed. What holds them up isn't known; that it's the machine, as separate processes stall in one
  run, is a claim. The other jobs of both runs passed.
- **Closing the app after host.test ran past the 60 s hook** (2026-11-16, a local full run under
  xvfb on #406's branch, other tests running beside it): all 23 of its tests passed, then its
  `afterAll` timed out. Which step (saving the trace, or the app's close) isn't known; each now
  says if it's still running after 20 s. The next time, that line shows which. A ui-tree test failed
  once beside it as well ("selects the row clicked when the click focuses it, scrolled": its row
  not drawn 20 ms after the scroll), and passed 5 of 5 alone; that the load was why is a claim.
- **The editor tabs' e2e test fails in a full local run under xvfb** (2026-11-12, and with main's
  harness too; passes in CI): "scrolls tabs that don't fit…" finds "Show Hidden Tabs" still shown
  after its 16 tabs are closed. The local window is 854×682, CI's 1280×900; that the size is why
  is a claim.
- **Find Action didn't list "Unstash Changes" once in a full local e2e run** (2026-11-11,
  feat/diff-window: the shelf test "unstashes the stash chosen", right after the test before it
  closed a diff window; the file alone passed five times). The trace was overwritten before it was
  read. `findAction` now prints the popup's field, its items and the focus when it fails.
- **The e2e test of saving when idle saved late again** (#186, run 43084558097, Linux, 2026-11-11;
  on time on all three OSes in #181's runs before): saved 5.3 s after the edit with the idle time
  at 1 s, the editor focused, no key, pointer or wheel event after the last key and no long task;
  no save of the file was slow (over 2 s from asked to written), so it was asked for late, or an
  earlier one found nothing to save. The page now logs each idle save as it starts, with the files
  modified then, which the test prints when it fails.
- **The agent's e2e test "lists its turn … and shows its diff" failed once in five runs**
  (2026-11-11, on the diff viewer's branch, in a full local run; the file alone passed four times):
  which assertion wasn't kept. The next failure's message will say. On macOS in CI (#169, run
  43007945845) it counted one "Write a file" turn in 15 s, not the two of the runs before and after
  the restart; it now prints the rows, the status bar, the agent's terminal and the app's standard
  error when that fails. Again on macOS (#184, run 43081109016): one turn, the status bar "Claude is
  done", the terminal "pretend claude: --resume fake-session" (the second run started), nothing in
  the standard error. Whether its hooks ran isn't shown: the pretend claude now prints each hook's
  end, how long it took, or its error.
  Again on macOS (#213, run 43207833335, 2026-11-12): one turn; the second run's hooks both ran
  (UserPromptSubmit in 1274 ms, Stop in 324 ms), so the turn was lost after them. A candidate, not
  measured: the host tells the UI "done" before it takes the turn's last snapshot and writes its
  ref, and the first test restarts the app as soon as "done" shows, which kills the host. Locally
  the ref was written by then in 4 runs of 4, but in one of them 6 ms before "done" was seen. The test now prints the turns' refs when the first
  run was done and when it fails (each id starts with the time it was kept), which tells which
  turn is missing. Since 2026-11-15 the app ends the host's input and the host finishes the
  snapshots under way before it stops (decision "The protocol and the host"): if the candidate was
  the cause, this doesn't happen again. That it was is still a claim.
- **The CSP test's click on New Branch… found it "not visible" on macOS in CI** (#168, run
  42993777988, 2026-11-11): the trace's screencast shows the branches popup open with the item
  highlighted 10 ms before the click. The popup closes when the window loses the focus or is
  resized; that either happened isn't known. The test now prints the popups, their items' boxes,
  the focus and the window's size when the click fails. The same click failed the same way in
  `app.test.ts` on Linux in CI (#181, 2026-11-11), with no frame report: every page now also says
  when its window is resized or loses focus, printed as each e2e file ends. In #181's passing run
  (43076863326) Linux's window had none; macOS's resizes came from the full-screen test alone.
- **The page stopped taking clicks for the rest of `editing.test.ts` on Linux in CI** (once, on
  2026-11-11, #166, run 43003358765): a click on System Settings' Global waited "performing click
  action" until it timed out, and every test after failed. The app now reports a page held up over
  2 s with the call stack it was running, and every e2e file prints these reports as it ends.
  (The "stall" in "commits a merge started elsewhere", thought to be the same, wasn't one: the
  test pressed Ctrl+Enter before the Commit window listed the resolved file, and Commit said
  "Select files to commit", as IntelliJ's; it now waits for the file to be put in.)
- **The HTTP login e2e test was never asked to log in, on macOS in CI** (#233, run 43309706008,
  2026-11-12; passed on #233's two runs before, and on Linux and Windows in the same run; the only
  such failure in the last 60 failed runs): after Push was clicked, no "Log In to" dialog in 15 s,
  and the tests after it timed out as if Push stayed busy, then the repository was left mid-merge.
  Whether git reached the test's server, or asked and the page never showed it, wasn't printed.
  The test now prints the window, the server's requests and their answers, and whether the login
  was asked within a minute after.
- **Push's e2e test "says why a push failed" found no Push dialog on Windows in CI** (twice in a
  row on 2026-11-09, PR #157, runs 42630517881 and 42632719305; passed on the next run and on
  Linux and macOS): Ctrl+Shift+K opened no dialog (none in the page), the commit there and its
  balloons as expected. That a push still under way had Push turned off is a claim: in the run
  after, Pushing… had already gone when the test before it ended. The test now prints the dialogs,
  balloons, log and status bar when it fails.
- **Commit and Push's e2e test failed on Windows in CI, and every push after it** (once, on
  2026-12-22, #515, job 157588857527; the only one in the last 30 Windows runs): "commits and
  pushes" failed after 12.1 s, the eight tests after it failed too, mostly at their 30 s, and
  closing the app took over 20 s. In the next file `history.record` took 10.2 s. Why isn't known:
  the job ran out of its 10 minutes, so Vitest printed no errors and no trace was kept. A push that
  took over 10 s, its balloon then looked for within `expect.poll`'s 1 s, would fit; it's a guess.
  Each failure now says why as it happens (`packages/e2e/test/setup.ts`), and the traces are kept
  when a job runs out of time.
- **The editor test "edits its document by real typing, with undo" failed once in CI** (Linux,
  2026-11-04, run 41836677496, on a change to the macOS native module alone): expected `'one'`,
  got `'one '`. Cause not found yet; not reproduced locally.
- **Two Find in Files tests failed in a full local run** (2026-11-07, on feat/log-filters; they
  pass alone): "searches only files the File mask takes" saw a search for each of three keys where
  it expects one, and "opens what it finds in the Find window" failed after it. That the keys
  came further apart than the search's 150 ms delay under the run's load is a claim, not measured;
  the earlier fix (ed7bffc) measured that for the test of typing.
  Again on 2026-11-08 (feat/indent, a full run while the machine's network kept changing): 4
  searches where 2 were expected; it passed alone 3 times.
- **A Log e2e test sometimes finds its toolbar's » hidden in a full local run** (WSLg; never alone,
  never in CI). Most of these failures were the test resizing the window after launch, before
  WSLg's window manager placed it, which undid the size (measured 2026-11-09: 1024×768, then back to
  1440×900 1 ms later, placed 0.85 s and 2.3 s after); the window now starts at the test's size
  (`CEREBRO_WINDOW_SIZE`), and in 6 full runs since, its size was never undone. Left: in 1 of
  those runs, the window at its size but off-screen (x -21824, where WSLg puts a window before placing it), the
  toolbar's items overflowing (289 pixels in 70) with its » hidden: the row's fit, in an animation
  frame, hadn't run. That frames don't run off-screen is a claim: WSLg won't move a window
  off-screen to measure it, and waiting for the window to be placed failed other files (a window
  stayed off-screen for over 15 s, which they ran fine in). The test now also prints how many
  frames the page draws in 500 ms when it finds the » hidden. On 2026-11-11 (feat/diff-unified,
  full local run), another way: nothing printed, so the » showed when checked, then hover found it
  hidden ("Element is not visible"): the row's fit changed between the two. What changed it isn't
  known yet.
- **The agent e2e test's turn sometimes didn't expand** (3 runs in 9 locally: its file row never
  showed; cause not found). The test double-clicks again until the turn shows expanded. If it's a
  real bug, users could hit it too. Again on 2026-11-15 (once in four local runs, the turn shown,
  its file row not after 5 s of double-clicks), so the retry doesn't hide it either.
- **The Python e2e test's go to definition sometimes fails on Windows in CI** (#78 twice, #82 once):
  Ctrl+B never reaches lib.py in 30 s, while the host, asked directly then, answers the definition
  in 1 ms. The test now also prints where the page is (tab, line, focus, popup) when it fails.
  #103's run showed it in lib.py at the definition, under a name-match popup: the answer came after
  the test's check, and the test pressed Ctrl+B again from there. The test now checks before
  pressing again (2026-11-02); that this was the whole cause is a claim until Windows runs stay
  green. #104's run showed the other side of it: a second press's late answer took the next test
  back to lib.sh. After more than one press, the test now waits out the host's 3 s (2026-11-03).
  #111's run (and one of #109's) failed every test after the shell one on Windows: Go to File
  never showed, after the shell test pressed Ctrl+B more than once. That a late name-match popup
  was left open is a claim; the tests now print and close a popup left open before Go to File.
  #115's run failed one step later: Ctrl+B reached lib.py, then Alt+F7 there never showed "Usages
  of walk" in 30 s (not reproduced in 3 runs on a local Windows machine). That step now prints
  the page and the host's answer too (2026-11-03).
- **Find Usages showed no name matches once on macOS in CI** (#326's run, 2026-11-14): host.test's
  "goes to a definition with Ctrl+click, and finds usages with Alt+F7" reached `export class Shape`
  in shape.ts, then Alt+F7 showed no popup in 5 s. The cause isn't known (the run printed nothing
  more); the test now prints the focus, the caret's line, the popups and the balloons when it
  happens again. #361's run showed the same (focus in the editor on that line, no popup or
  balloon); the test now also waits 25 s more and prints whether, and when, the list showed.
- **The e2e completion test once showed no list on Windows** (CI on #121, 2026-11-04): after
  `shape.wi` was typed, with the editor focused and no popup open, the list never showed. The cause
  isn't found. The test's output asked the server again with the file as on disk, not as typed, so
  it showed nothing useful. It now asks with the editor's text (checked locally: `width`).
