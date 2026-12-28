# An agent that shows you: a design

**Not approved, nothing built,** and to be rewritten with the lead session: Ido (2026-12-28) wants only a
project's manager agent to control Cerebro (`phase-2-notes.md`, note 1). Claude's proposal (2026-12-25). Ido: "I also want to have some sort of a
built in mcp that will allow agents to puppeter the gui of cerebro to walk the user through changes, an
inspection, diagnosis, a proposal/plan, and such".

An agent explains its work in text, naming files and lines, and you go and find them. Here it takes you
there: the place opens in Cerebro, with what it has to say beside it, a step at a time.

## A walkthrough

An agent hands Cerebro a title and its steps. Each step is **a place** and **a few words about it**. You
go through them, or it takes you through:

```
 checkout.ts                                   │ ● Why the total is wrong          2 of 5
 41   const subtotal = sum(items);             │
 42 ▌ const promo = applyPromo(subtotal);      │ The promo code is applied here, before
 43 ▌ const total = discount(promo);           │ the discount, so it's counted twice.
 44   return round(total);                     │
                                               │ [Back] [Next]      Ask about this…
```

- **A place** is one of: lines of a file; lines of a diff (the session's changes, a turn, a commit, or the
  working tree); a card on the board; or none, for words alone.
- **What it's for** is up to the steps, not a mode: changes in the order they make sense; a diagnosis, from the
  symptom to its cause; an inspection's findings; a plan, at the places it would change.
- **Ask about this…** sends your question to the session with the step's place, as a review note does. Its
  answer comes in Chat, and it may add steps or change those ahead.
- **A plan ends with your answer:** Approve, or Ask for Changes with your words, sent to the session as your
  next prompt.
- **You can wander off.** Opening something else leaves the walkthrough where it was; Next takes you on.
- **It's kept with its session,** to go through again, from its tab and from its card on the board.

## Who holds the wheel

**The agent, by default** (Ido, 2026-12-25: "it needs to be configurable, but i want agents to have full
control by default"). Claude had recommended that you press Next. A setting, **Agents Can**, has:

| Choice                        | What agents do                                                          |
| ----------------------------- | ----------------------------------------------------------------------- |
| **Control Cerebro** (default) | open places, go from step to step and run Cerebro's commands themselves |
| **Show, When I Press Next**   | offer walkthroughs, which you start and step through                    |
| **Nothing**                   | nothing: they aren't given the tools                                    |

- **By its commands, not by clicks:** an agent opens a place or runs a command by its name, as Find Action
  does. It's the whole of what Cerebro can do, without guessing where a button is.
- **You see who's doing it:** while an agent has control, a line over the editor says which session, with
  **Stop**. Escape stops it too.
- **You take over by touching:** a key or a click in the window pauses it; Continue gives it back. Otherwise
  what you type could land where it has just moved to.
- **One at a time:** a second session that wants control waits, and says so.
- **Its words look like an agent's:** marked with the session's name, as plain text, so they can't pass for
  Cerebro's own.

**Recommended to stay yours even so,** whatever the setting:

1. **Answering a permission request,** its own or another session's, and typing in a session's terminal,
   which comes to the same. An agent that could would have no permissions left to ask for.
2. **This setting.**
3. **What can't be undone or leaves your machine:** Push, Roll Back, deleting. It runs them, but Cerebro asks
   you first, as it does its own dialogs' questions.

That matters as agents read files, pages and other sessions' words, any of which can carry instructions
that aren't yours.

## The tools

| Tool               | What it does                                                         |
| ------------------ | -------------------------------------------------------------------- |
| `show_walkthrough` | shows one: a title, its steps, and whether it ends with an approval  |
| `change_steps`     | changes the steps not yet reached, or adds some                      |
| `what_user_sees`   | the file, lines or diff shown and what's selected, when you ask      |

With control, it also has `open_place`, `next_step`, `list_commands` and `run_command`.

`what_user_sees` lets you say "what's wrong with this?" without saying what "this" is. It's given the project's
files alone, never a terminal's text or another project's.

## One server, for this and the lead session

`docs/design-lead-session.md` needs tools from Cerebro too. They'd be one MCP server, part of the host,
given to each session Cerebro starts through Claude Code's `--mcp-config`. Every session gets the
walkthrough; a lead session gets its own tools as well.

- **A session is known by how it was started,** as its hooks are now, so it can only offer walkthroughs as
  itself.
- **Nothing of yours is changed:** it's given as Cerebro starts the session, not written to your Claude Code
  settings. Sessions outside Cerebro don't have it.
- **When agents use it:** when you ask to be shown something. That they'd do it unasked, after a large change
  say, would be a line in what the server tells them; off to start with.

To be measured before it's built: whether a resumed session gets the server again; what the tools cost in
context for each session; whether Claude Code asks for permission at a tool's first use, and what that
looks like; and how good the steps are that agents make, which decides whether any of this is worth it.

## Built in this order

1. The server, the setting, and `show_walkthrough` with files and words. Enough to try with real sessions.
2. Diffs as places, Ask about this…, and walkthroughs kept.
3. Running commands, with what stays yours.
4. Plans with their approval, cards as places, `change_steps` and `what_user_sees`.

## For Ido

1. **Does full control leave out the three things above?** **Yes,** the first two above all. Without them,
   any agent could approve anything.
2. **Where do the words go: beside the code, or in a bar at the bottom?** **Beside it,** at the step's lines,
   where review notes already are. A bar is further from what it's about.
3. **Before or after the lead session?** **Before:** it's of use with one session, every day, and builds the
   server that the lead session needs.
4. **Only when you ask, to start with?** **Yes.**
