# Cerebro developed in Cerebro, and a session that leads: a design

**Not approved, nothing built.** Claude's proposal (2026-12-25). Ido: "can you help me manage the other
sessions? can we bake it into the app so that I can continue developing cerebro using cerebro?"

Two parts, each of use alone: a copy of Cerebro that's safe to work in, and a session that keeps an eye
on the others.

## Part 1: a copy to work in

### What was measured (2026-12-25, Linux under WSL)

The packaged app of 2026-12-22, unpacked, and a build of that day's `main`, on one throwaway repository:

- **They run side by side,** each with a data folder of its own: both windows open, nothing in either's log,
  each one's storage its own after a restart.
- **With one data folder both also start, and say nothing, but lose data.** A project's sessions, groups and
  cards are one file that each copy writes whole: two stores on one file, a card added in each, and only the
  last one's was left. The pages' storage parted too: the second copy's was gone after a restart.
- **One folder is what they get today.** The installed app and `npm run app` both use `Cerebro IDE`'s
  folder unless `CEREBRO_USER_DATA` says otherwise.
- **`npm run app` can't open a window from Cerebro's own terminal: a bug.** The terminal is meant to leave out
  `ELECTRON_RUN_AS_NODE` (`UNINHERITED`, `terminals.ts`), but node-pty writes a variable set to `undefined`
  as the text `undefined`. Electron started there ran as Node. The `CLAUDE…` variables left out the same way
  are there too, as `undefined`.
- **The terminal also passes on** `CEREBRO_REPO`, `CEREBRO_SESSIONS`, `CEREBRO_INDEX_CACHE` and
  `CEREBRO_SCRATCHES`, which are the host's own. A copy started there would open the project the terminal is
  in (read from the code).

Not measured: macOS and Windows; both copies with the same worktree open for long. Local History's and the
turns' snapshots are kept in the repository itself, so both copies would write them there.

### Proposed

1. **Terminals leave out what isn't theirs,** truly unset, the host's own `CEREBRO_…` variables included.
   A bug's fix, with a test that starts a real terminal.
2. **`npm run app` has a data folder of its own,** "Cerebro IDE Dev", and says "Dev" in its title. The first
   time, it starts empty: your projects and settings stay with the installed copy.
3. **A second copy on the same data folder doesn't start:** it brings the first one's window forward, as
   IntelliJ does (a claim). Nothing can then be lost this way.
4. **You work in the installed copy,** made by `npm run installer`, privately. It's replaced when you choose
   to, with no agent at work: closing it ends them, and they resume when it's opened again.
5. **Each session that changes code has a worktree of its own,** which it makes itself. `npm run app` serves
   the page from the checkout's files, so an agent editing the checkout it runs from changes the app you're
   using.

## Part 2: a session that leads

An ordinary session, with its Terminal and Chat, that also knows about the others. One for a project,
started by **New Lead Session**, and marked in Agent Sessions. You ask it "what's going on?", "what
should I look at first?", "split this into tasks".

### What it can do, to start with

| It can                                                            | It can't                                   |
| ----------------------------------------------------------------- | ------------------------------------------ |
| list the sessions: state, place, what each asks, files changed     | answer another session's permission request |
| read what was last said in one, and its changes                    | start, end or rename a session             |
| read the board                                                     | move a card, or say it's done              |
| **propose a card,** which you accept, edit or turn down            | change its own limits                      |

- **A proposed card** is in To do, marked "Proposed", with Accept and Dismiss. It can't be started before it's
  accepted. This changes the board's design, which left out agents making cards.
- **It looks when it's asked.** It isn't woken when a session finishes: that would spend your usage without
  you. Cerebro's own list and notifications tell you what needs you.
- **What other sessions say is information to it, not instructions.** It's told so, but that's no guarantee;
  the limits above are what hold, as they're in the tools it's given.

### How

Cerebro's host gives the lead session a few tools through Claude Code's `--mcp-config`, a flag of its CLI
(2.1.358); the other sessions don't get them. The server is the one in `docs/design-walkthrough.md`, which
would be built first. They answer from what the host has already: the sessions,
their transcripts, their changes and the cards. That a session resumed gets the tools again is to be
measured, as is what the tools cost in context.

**Turned down:** Claude Code's own messages between sessions, as the way to do it all. They work today, with
nothing to build, but they don't know the board, the changes or what a session asks, and each question
interrupts the session it's put to.

### Later, each on your word

1. **Sending a session a message,** shown to you first, then without asking for the sessions you choose.
2. **Starting accepted cards** by itself, up to a number at a time.
3. **Sessions outside Cerebro, live.** `claude agents --json` gives each local one's id, name, folder and
   whether it's busy, those in terminals too (measured: 4 here). They'd be listed apart, to look at; opening
   one that still runs would run it twice. Cloud sessions aren't in it.

## For Ido

1. **Part 1 before the rest?** **Yes:** the lost data and the terminal's bug are there whatever becomes of
   part 2.
2. **Should `npm run app` move to a folder of its own?** It's what you run today, so your projects,
   settings, sessions and cards would stay behind, for the installed copy. **Yes,** and you'd move to the
   installed copy the same day.
3. **A lead for each project, or one for all?** **For each project,** as the board and sessions are. One
   for all could come once that's been used.
4. **Only proposing cards at first?** **Yes.** Starting them comes when you find you accept nearly all.
5. **What's it called?** "Lead session" is a working name.
