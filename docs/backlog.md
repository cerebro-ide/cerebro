# Backlog

Work to do, tracked here rather than in GitHub issues, which are for other people's reports (Ido,
2026-10-26). An item goes when it's done; the stages and their order are in `decisions.md` ("A
basic IDE before git and agent management").

## Phase 1: what's left

Ido (2026-12-17): "let's work now on what we're sure about, keep anything else until the end and
then decide about it" (decision "Phase 1's end"). Phase 1 is this list, in no set order:

- AI sessions in a side panel, each session a tab: designed with Ido first ("Several Claude
  sessions, as tabs", below);
- a release: made by the Installers workflow (decision "The installer");
- the known gaps that get in the way of daily use ("Known gaps", below).

WebStorm parity goes on from every decision's Not yet list, Claude choosing and deciding (Ido,
2026-12-23: "I want you to continue working on WebStorm parity where you make the decisions"): what
helps a person see and check code and an agent's work first, what does by hand what an agent would
last (the test in "Phase 1's end"). Everything else in this file marked for Ido's word waits for it.

All of it is finished before phase 2 (Ido, 2026-12-25: "If its not too much work I'd rather we finish
it properly"). Built by 2026-12-25; what's left of the flaky tests is in "Known gaps", waiting to be
seen again.

## To fix soon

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

- (That window was removed 2026-12-23.) One `claude` per worktree, in the Claude tool window, kept by the key `claude:<worktree>`; its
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

### Claude on Windows: what's left

Built (2026-12-22, #547; decision "Agent status and resuming", On Windows). Left:

- **The real Claude Code on Windows** hasn't been tried, only a pretend one (`docs/questions.md`).

### Ido's notes on phase 2 (2026-12-28)

`docs/phase-2-notes.md`: a manager agent, the board, GitHub, Jira, and the window itself. Not to be built
before Ido says so.

### Features from Orca (phase 2)

Ido (2026-11-23): "I like some of the features in https://orca.dev/ - we should look into
integrating some of them into our IDE". Which ones isn't chosen yet: to look into, with Ido.
Ido (2026-12-17): "for phase 2, orca is a great inspiration for the AI feature we'd like to
support".
Approved in outline (2026-12-22): `docs/phase-2-proposal.md`; the first piece, being built:
`docs/design-review-notes.md`.

### Several rows selected in a tree: the rest of the actions

Ido approved it (2026-11-23); `ui-tree` takes several rows, and the Commit window's Show Diff,
Rollback, Shelve and Space and the Project view's Delete take them all (decision "Several rows
selected in a tree"), and so do its Cut, Copy and Paste, the shelf's Unshelve and Delete, and the
Commit window's and Agent Changes' Jump to Source, a commit's files' Revert and Cherry-Pick
Selected Changes, and Enter in the Project view, Structure, the
hierarchies, Problems and the Find window.
In the Log, Copy Revision Number takes them all, and the actions for one commit are off with
several; Cherry-Pick, Revert and Drop take them all, and Squash Commits makes them one. Since
2026-12-22, so do the rest of a commit's files' actions, the shelf's Show Diff, Problems' Jump to
Source and Agent Sessions' menu, which was every tree with an action left. Agent Changes' Show
Diff with files of several turns stays as it is, through the first one's turn's alone (decision "What
no longer waits for Ido").

### Find's e2e test types beside its field on macOS, cause not found

`find.test.ts`, "finds and replaces in the open file, with the find bar", twice on macOS in CI:
- #486 (2026-12-04): the find bar counted `1/4` for "Shape" in `src/use.ts`, which has 3; the Find
  window's test after it then failed, as the replace hadn't happened.
- #510 (2026-12-22, run 50973646312): the count was right, and the file was saved as `import { Form }
  from './apeshape';`, an `ape` typed into the editor before `shape`. That fits "Sh" reaching the
  find field (3 matches, so the count passed) and "ape" the editor, though why isn't known.
The test now prints the editor's text, each find field's value and the count when it fails.

### The rename test failed once under load, cause not found

`main-app.test.tsx`, "renames the name at the caret on Shift+F6 in every file its server says, saved",
failed once in a full local run on a busy machine (2026-12-22); its message wasn't kept. Not seen
again: 66 runs of 66 passed, six at a time at a load of 14. Its failure prints what was written
(`fs.write`'s requests), so the next one's log says more: keep it.

### The status bar's tooltips test is slow in some full runs, cause not found

`main-browser.test.tsx`, "says what each item on the status bar is" (2026-12-31, while #620 was made): in
five full local runs with its change it took 16 (out of time), 8.3, 9.2, 2.6 and 2.5 s; in five of `main`,
2.4 to 2.9. In the first, everything was about 1.3 times slower; in the second, nearly this file alone. It
wasn't seen again in shorter runs, six of each, beside other browser tests: 1.1 to 1.2 s with the change,
1.1 to 1.3 without. Over 5 s, it now prints each step's time and the frames drawn: keep that log.

## Known gaps

- **The boot test "shows the IDE in a window with projects" failed once in a full local run**
  (2026-12-23): "Mock /src/main.tsx wasn't resolved. This is probably a Vitest error", thrown as the
  mocked `main.tsx` ran. Vitest throws it when the page runs a mock's code before the page itself was
  asked for the mock's exports (`getFactoryModule`, read in its source); why it was served without
  asking isn't known. Not reproduced in 30 runs of the four boot tests (`boot-*`), which each mock
  it, on an otherwise busy machine.
- **Two hover tooltips at once, in one full e2e run** (2026-11-18, fix/tab-switch-flicker): the
  Ctrl+Q test found `module "./lib"` beside its own; not seen in two more runs, nor in the app
  switching tabs by mouse or Ctrl+Tab with a hover showing (each closed it). The test now looks at
  the shown editor's and, failing, prints each editor's tooltips and whether it's shown.

- **Lezer's HTML reads a tag's name without its digits** (`@lezer/html` 1.3.13, `nameChar`,
  measured 2026-11-16): `<h2>` is read as `h`, so its rules for closing an open `<p>` (`closeOnOpen`)
  never match a heading. A heading after a `<p>` left open is the paragraph's child: indented in
  it, folded with it, and moved inside it (IntelliJ's `htmlUnclosed` mover test, kept as expected
  to fail). To report to Lezer, at Ido's word (it's outward-facing).

- **Browser test files that sometimes don't load in a full local run** (2026-11-16, #432's check
  in a worktree, 240 files): four files failed with "Vitest failed to find the runner", or "The
  iframe … did not become ready within 60000ms", and passed alone. In CI the same had a cause
  (2026-12-23, jobs 158756228237 and 158756228246): Vite's scan of the dependencies failed on an
  import it couldn't find (`react/jsx-dev-runtime`, in `file-icons.tsx`), so it bundled them during the
  run and reloaded the pages. Fixed that day (`800e86a5`), and not seen since; a run with an empty
  cache passes. That November's was the same is a claim.

- **The host's shelf and stash test ran past its 5 s** once in CI (#568, job 158180233733,
  2026-12-23, one step stuck for over 3 s) and twice locally with a full check beside it (5,067 and
  5,117 ms; 1 s alone). It's two tests since 2026-12-24, each about half as long, and not seen since;
  one that fails prints git's last commands.

- **Editing:** see "Not yet" in the decision "Editing and saving".
- **Errors and warnings:** see "Not yet" in the decision "Quick fixes: Alt+Enter" (IntelliJ's own
  intentions, Fix All).
- **Typing over a whole file's highlighted text logs a blocked inline style** (seen 2026-12-25, a shell
  script starting with a comment, Ctrl+A then typing; not in a plain text file). The text comes out
  right. A guess: Chromium keeps the style of what's typed over, which the CSP refuses. Harmless as far
  as seen.
- **Merge conflicts:** see "Not yet" in the decision "Merge conflicts".
- **The diff viewer:** see "Not yet" in the decision "The diff viewer, as IntelliJ's".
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
  run, is a claim. The other jobs of both runs passed. In #620's (2026-12-31, job for `13c02aa3`),
  `git ls-files -d` took over 5 s as language-servers.test began, and `index.definitions` up to 80.8 s:
  "follows a Markdown link to its heading" gave up after its 30 s.
- **Closing the app after host.test ran past the 60 s hook** (2026-11-16, a local full run under
  xvfb, other tests running beside it): all 23 of its tests passed, then its `afterAll` timed out.
  Which step isn't known; each now says if it's still running after 20 s. Not seen since.

- **Commit and Push's e2e test failed on Windows in CI, and every push after it** (once, on
  2026-12-22, #515, job 157588857527; the only one in the last 30 Windows runs): "commits and
  pushes" failed after 12.1 s, the eight tests after it failed too, mostly at their 30 s, and
  closing the app took over 20 s. In the next file `history.record` took 10.2 s. In #618's (2026-12-25) it took 5.9 and 7.6 s, and a rollback, which takes two, 5.8 s. Why isn't known:
  the job ran out of its 10 minutes, so Vitest printed no errors and no trace was kept. A push that
  took over 10 s, its balloon then looked for within `expect.poll`'s 1 s, would fit; it's a guess.
  Each failure now says why as it happens (`packages/e2e/test/setup.ts`), and the traces are kept
  when a job runs out of time.
  It came again the same day (#547, job 158103423975), with a trace: the main window's page had
  stopped, not slowed. At the end of "edits the file from its diff window", once what was typed in
  the diff's window was taken back with six Backspaces, a plain read of the main page never
  returned, and the page answered nothing after; the pushes failing later follow from that. What
  stopped it isn't known: 12 runs of the file on a real Windows machine all passed. From #547 on,
  the tests print where a stuck page is (its call stack) as it happens, so the next one says.
  And again (#552, job 158146279747, `agent.test.ts`), with a trace: reads of the main window's page
  answered every 60 ms, then one never came back, 2 s after a diff window was closed; the app then
  took over 60 s to close. The call stack never came either, which is so when no script runs: the
  page was held up in Chromium's own code. Both windows had been at work moments before, but each has
  a process of its own (measured on Linux), so what links them, if anything does, is a process they
  share, as the GPU's: a guess. From #562 on, a page stuck for 20 s in the e2e tests is ended with a
  crash dump, kept with the traces (`dumps/`): its main thread's native stack is what to read next,
  with Electron's symbols.
  And again on 2026-12-25 (#612, job 159826298691, `agent.test.ts`), 1.5 s after a review note was
  sent, a diff window closed shortly before: reads of the main page answered every 60 ms, then one
  never came back, and closing the app took over 60 s. No dump: a page is ended with one after 20 s
  (`STUCK_MS`), and the test gave up after 15 and began closing the app, after which none was made.
  From 2026-12-25 on it's after 10 s, so the next one has a dump.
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
- **Failures of November not seen since** (the logs of the 256 jobs that failed from 2026-11-10 to
  2026-12-25 read, 2026-12-25). No cause was found for them; each test prints what it lacked if it
  fails again, and what was seen then is in this file's history (before 2026-12-25):
  - the agent's "lists its turn" counting one turn, on macOS (last 2026-11-12);
  - New Branch… "not visible" as it's clicked in the branches popup (2026-11-12);
  - the page taking no clicks for the rest of `editing.test.ts` (2026-11-11);
  - no login asked for, or no Push dialog, in `commit.test.ts` (2026-11-12);
  - no completion list on Windows (2026-11-12), "Unstash Changes" not listed by Find Action
    (2026-11-11), and a space left by "edits its document by real typing" (2026-11-04).

  Those that came again in December had causes, each fixed: the save when idle that came late (the
  window's focus started a read of the changes each time, and the save waited behind hundreds:
  `0bb77cb6`), Find Usages with no matches (the caret lost to the text's start as a popup gave the
  focus back: `b166608d`), Parameter Info gone as an argument's typed (`a4ea3582`), Ctrl+Z before a
  rename was saved (`599be73b`), and a click lost in the Commit window as its rows were drawn again
  (`4cabcb26`; a double click's second still could be, until 2026-12-25).
