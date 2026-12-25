# Ido's UI review

What Ido says while using Cerebro, an item per remark: what happens now, why, and what's proposed.
Begun 2026-12-25, with the Chat view and the board.

## How to use this file

- **An item is a proposal** until its status says otherwise. Only what says approved is built.
- **Each item has:**
  - **Ido's words,** quoted, with the date; Claude's reading of them apart, where they leave room;
  - **Kind:** a bug, with the steps that show it (they become the failing test), or a change of design;
  - **Now:** what happens and why, by file and function, each fact measured, read from the code, from
    documentation, or a claim; and the decision it would change, if there's one;
  - **Proposed:** what the user will see, the edge cases, and what stays as it is;
  - **Questions,** each with a recommendation;
  - **Status:** proposed; approved (the date, Ido's words, and whether to build it now); or being built
    (the branch);
  - **Depends on,** when it does.
- **A remark with two problems is two items,** when one can be fixed without the other.
- **An item of several parts** has a design of its own, `design-<name>.md`, linked from here.
- **An item goes when it's built or turned down.** What lasts of it goes to `decisions.md`, or to a comment
  in the code where it's local.
- Numbers aren't used again. The code is as of `ee36ad2b`, unless an item says otherwise.

## 1. A session's changes in its tab, in place of the Agent Changes window

- **Ido (2026-12-25):** "The idea of agents changes as a separate panel is not working and should be
  rethought. maybe it should be part of the chat agent view [...] it's nice to have a log but this isn't
  something people are likely to want exposed all the time, but only for inspection."
- **Kind:** a change of design. It changes the decision "Agent turns", and replaces the window of
  `design-agent-changes.md`.
- **Proposed:** `design-session-changes.md`, with its questions.
- **Status:** proposed.

## 2. What's sent to a session goes out with its terminal's unsent text

- **Ido (2026-12-25),** after pressing the model's name under Chat's field sent Claude "agents
  changesagents changesagents changesagents changes/model": "this last message was the result of
  pressing the model name in the prompt area, which also isn't friendly".
- **Kind:** a bug. To show it: type something in a session's terminal without sending it, switch to Chat,
  and press the model's name. By the code, the text and `/model` go to Claude as one prompt.
- **Now** (read from the code): the button types `/model` and Enter in the session's terminal
  (`sendPrompt`, `terminals.tsx`). Nothing looks at what's typed there first; `takesPrompt`
  (`sessions.tsx`) only asks when the session waits for the user. The effort's button, a prompt sent from
  Chat and review notes go the same way. A rename doesn't: `tellName` waits for an empty prompt, because
  of this same problem (decision "Agent sessions"). How the text came to be there four times isn't known.
- **Proposed:** before anything is sent to a running session, its prompt is checked, as `tellName` does. If
  it isn't empty, nothing is sent, and a dialog says "There's unsent text in this session's terminal", with
  Show Terminal. What was written in Chat, or the notes, stay where they are. A session that isn't running
  is sent to as now.
- **To be measured:** that the check holds while Claude works, when a prompt sent from Chat has to go
  through as it does now; and on Windows, where the empty prompt's look isn't measured.
- **Question:** build it before the rest? **Yes:** it sends Claude things nobody meant to send.
- **Status:** proposed.

## 3. The model and the effort changed without leaving Chat

- **Ido (2026-12-25):** as in 2: it "isn't friendly". That this means leaving Chat too is Claude's reading.
- **Kind:** a change of design. The decision "Agent sessions" has the choice made in the terminal, "kept so
  (Ido, 2026-12-25)".
- **Now:** the button leaves Chat for the terminal, where Claude Code's list is, and stays there after.
- **Proposed:** the button opens a small popup above it with Claude Code's own list in it: the session's
  terminal, shown there while the list is open. A choice, or Escape, closes it, with Chat and its draft as
  they were. The lists stay Claude Code's own, as decided: they alone know the account's models, and can
  change one for this session only.
- **Turned down:** a list of Cerebro's own that types `/model <name>`, which also changes the default for
  new sessions (Claude Code's documentation); and starting the session again with `--model`, which would stop
  what's running.
- **To be measured first:** how the popup can tell that the list has closed (a hook tells of a switched
  model, not of Escape or the effort), and how the list looks in a terminal that small.
- **Question:** the popup, or is the terminal enough once 2 is fixed? **The popup.**
- **Depends on:** 2.
- **Status:** proposed.

## 4. The context's ring counts to where the conversation is compacted

- **Ido (2026-12-25):** "the context max in the prompt area shouldn't be 1M, but the configured default max
  tokens before comprassion."
- **Kind:** a change of design, of the ring in the decision "Agent sessions".
- **Now** (read from the code): `ContextRing` (`chat.tsx`) fills by the tokens' share of the session's
  `window`, the hooks' `context_window_size`: the model's whole window. By Claude Code's documentation, it
  compacts at the auto-compact window, which can be smaller. Ido's settings have it for Opus 5.5, 350,000.
- **Where the number is:** in no hook, as far as was found (the hooks' page was read in part). The status
  line is given a share of it, and it's the user's own (Ido, 2026-12-22: "Don't override the users status
  line"). So it's read as Claude Code's documentation says it's set, the first there is of:
  1. `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, in the session's environment;
  2. `modelSettings.<model>.autoCompactWindow`, then `autoCompactWindow`, in Claude Code's settings files,
     by their order;
  3. its default: 400,000 on current models with a 1M window, else the model's window.

  Never more than the model's window. With auto-compaction off, it's the model's window.
- **Proposed:** the ring and its tooltip count to that number: "120,000 of 350,000 tokens before compaction
  (34%)", with the model's window on a second line. A change of the settings shows at the session's next
  hook.
- **What it can't tell:** a limit Claude Code raises itself (a session resumed past 400,000, or very long
  instructions), and one kept in the organization's settings on a server. It also compacts a little before
  the number: at about 367,000 of the default's 400,000 (its documentation).
- **Questions:**
  1. Count to the setting, 350,000, or to where it's thought to compact, a little before? **The setting:**
     it's the number you chose, and the only one documented for every size.
  2. For a model with no setting, show the documented default? **Yes,** with "by default" in the tooltip, as
     it can change with a version of Claude Code.
- **Status:** proposed.

## 5. The Markdown preview runs ahead of its editor

- **Ido (2026-12-25):** "sync scroll in markdown side by side view isn't working properly".
- **Kind:** a bug, since the preview first followed the editor (`c89d006c`, 2026-11-13). To show it: scroll
  a long Markdown file in Editor and Preview, in several steps. The preview is soon at its end, and stays.
- **Now** (measured in the browser tests' Chromium, at `915e30ec`: an editor beside its preview, scrolled to
  its end in 40 steps): in 30 short parts of plain prose, the preview was at its end with the editor a
  quarter of the way down, and 31 of the 40 steps didn't move it.
- **Why:** `follow` (`markdown-preview.tsx`) measures the blocks from
  `body.getBoundingClientRect().top - container.scrollTop`. The body's top has already moved by the scroll,
  so it's counted twice, and each step adds what's scrolled so far. The first scroll from the top is right,
  which is all the test does ("shows the editor's top line's block at its top").
- **Proposed:** measured from the body's top alone. Tried in a copy: the preview was at 25%, 49%, 74% and
  98% with the editor at 25%, 50%, 75% and its end, and the 20 tests of `markdown.test.tsx` passed. The
  test to add scrolls twice.
- **Question:** build it now? **Yes:** it's one line and a test.
- **Status:** proposed.

## 6. The Markdown preview in long blocks, and scrolled itself

- **Ido (2026-12-25):** as in 5. What's left once 5 is fixed; that it's part of the remark is Claude's
  reading.
- **Kind:** two bugs, and a change of design (the last). It adds to the decision "A Markdown file's preview".
- **Now** (measured as in 5, with 5 fixed):
  - **A file's last block isn't followed.** Ending in a table of 60 rows, the preview stopped 1,630 pixels
    before its end; in a list of 60, 876. `follow` takes the last block to end at a line no file has, so
    the preview stays at the block's start.
  - **A long line wrapped in the editor makes it jump.** The editor tells its top line alone, not how far
    into it: 24 of 40 steps didn't move the preview, and one moved it 834 pixels, more than its height. Only
    with Soft-Wrap on, which is off to start with.
  - **Scrolling the preview doesn't move the editor.** It was built one way, as IntelliJ's is by the
    decision.
- **Proposed:**
  - the last block ends at the file's last line, and with the editor at its end, the preview is at its own;
  - the editor tells how far into its top line it is, and the preview follows within the line;
  - scrolling the preview moves the editor to what's at the preview's top. Only the side under the pointer,
    or with the keyboard, leads, so the two don't push each other.
- **Question:** should the preview move the editor too? **Yes:** it's what side by side leads one to expect,
  though it's more than the decision has from IntelliJ.
- **Depends on:** 5.
- **Status:** proposed.
