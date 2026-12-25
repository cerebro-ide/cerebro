# Phase 2: a proposal

**Approved in outline** (Ido, 2026-12-22: "yes to all", to the four questions at the end). Each piece
is still designed with Ido before it's built. Ido's starting points:

- "The gist is to create an IDE that isn't focused around writting code but instead around inspecting
  code and managing AI agents work" (the first brainstorm);
- "for phase 2, orca is a great inspiration for the AI feature we'd like to support" (2026-12-17).

Orca's features are as its docs describe them (https://orca.dev/docs, read 2026-12-22), not tried.

## Where Cerebro is

It has what most of this builds on: sessions as tabs, each with a Terminal and a Chat, in the user's
groups; their status, and the count of their background tasks; Follow Session; a snapshot before and
after each of an agent's turns, listed in Agent Changes; and WebStorm's diffs, history and
navigation.

What's missing is the way back. An agent's work can be inspected closely, but what's found has to be
typed to the agent by hand, and a turn that went wrong can't be undone as one.

## First: closing the loop

### 1. Review notes, sent to the agent

As Orca's Annotate AI Diff: a note on a line, or several, of a diff or a file; then all of them sent
to a session in one prompt, each with its file and lines.

- Notes are added from the gutter, or a key on the caret's line or the selection, in any diff of the
  working tree and in the editor. They move with their lines, as bookmarks do.
- A **Review** tool window lists them by file. **Send to Agent** gives them to a session, the active
  one to start with, as Chat's prompts are sent.
- Once sent they stay, marked so, until resolved: that's how a fix is checked.

It's first because it joins the two halves of the IDE, and because most of it exists: the diffs,
the gutter, places that move with an edit, and sending a prompt.

### 2. Agent Changes that a session's work can be judged by

- **Told apart by session** (Ido, 2026-11-03: "the changes window needs to be aware of this"): turns
  under their session, or only the active one's.
- **A session's changes as one:** every file it changed, from before its first turn to now, as one
  diff. This is the view to review before a commit; a turn's is for how it got there.
- **Roll back a turn, or a file in it,** from its snapshots. Where a later change is in the way, it
  says so and changes nothing.
- **Reviewed marks:** a file ticked as read, until it changes again.

"Since the session started" was dropped from phase 1, as WebStorm has nothing like it (2026-11-03).
This asks for it back.

### 3. Knowing what needs you

Cerebro has a status bar widget with the counts, and a balloon. To add:

- **A list behind the widget,** as Orca's Agents feed: every session in every open project, those
  waiting for you first, each with its last words. A click goes there.
- **A system notification** when a session needs you or finishes while Cerebro isn't the window in
  use. A setting turns it off.

## Then

### 4. The board

**Being built** (2026-12-25): `docs/design-board.md`, and the decision "The board".

Ido's own idea from the first brainstorm ("managing a kanban board for agents"). Orca's worktrees have
statuses (to do, in progress, in review, completed). A card would be a task, with its session, its
worktree and its changes. It needs a design with Ido before it's estimated, above all what a card is
before it has a session, and who moves it.

### 5. Every session there has been

As Orca's Agent Session History: search past Claude Code sessions, those started outside Cerebro too,
and resume one in a tab. Claude Code keeps them on disk, and Cerebro reads those files already.

### 6. Who wrote each line

As Orca's Attribution: in the editor's annotations, beside git's author, the turn and the prompt a line
came from. The snapshots hold what's needed for turns made in Cerebro; how fast it is on a long
history has to be measured.

### 7. Idle sessions put to sleep

As Orca's hibernation: a finished session not looked at for a while has its process ended, and resumes
when its tab is shown. Worth it only if several idle sessions cost much memory: to measure first.

Measured once, roughly (2026-12-22, Linux, Claude Code 2.1.354, two processes of a remote session, not
Cerebro's own terminals): 188 and 280 MB resident, 95 and 186 MB each's share of memory. Ten idle
sessions would then take 1 to 2 GB.

## Left out, unless Ido wants them

- **Several agents racing on one task,** each in a worktree Cerebro makes: Ido's rule is "the session
  should create the worktree, not us". Comparing two sessions' work would come with 2.
- **A browser with a "point at it" mode:** useful for web work, but a large piece beside the point.
- **Other agents** (Codex and others), **bots** from Slack or Linear, **a phone app, remote machines,
  accounts and usage.** The usage limits are the status line's alone, which stays the user's.

## Order, and what's needed from Ido

1, 2, then 3, each a pull request or a few, each designed with Ido first where it shows something new.
2 and 3 are approved and built (2026-12-22): `docs/design-agent-changes.md`, `docs/design-needs-you.md`.

1. Is the order right: review notes first? **Yes:** the design is `docs/design-review-notes.md`.
2. Does "a session's changes as one" come back, having been dropped from phase 1? **Yes.**
3. Should rolling back a turn exist, as WebStorm has nothing like it? **Yes;** where a later change is
   in the way, it says so and changes nothing.
4. Is the board in phase 2, or after it? **In it,** designed after the first three.
