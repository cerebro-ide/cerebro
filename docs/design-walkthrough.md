# An agent that shows you: a design

**Not approved, nothing built.** Claude's proposal (2026-12-25). Ido: "I also want to have some sort of a
built in mcp that will allow agents to puppeter the gui of cerebro to walk the user through changes, an
inspection, diagnosis, a proposal/plan, and such".

An agent explains its work in text, naming files and lines, and you go and find them. Here it takes you
there: the place opens in Cerebro, with what it has to say beside it, a step at a time.

## A walkthrough

An agent hands Cerebro a title and its steps. Each step is **a place** and **a few words about it**. You
go through them:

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

**You do.** An agent offers a walkthrough; Cerebro moves only when you press Start and Next.

- **An offer is quiet:** a line in the session's Chat and a notification, "Why the total is wrong, 5 steps",
  with Start. It never takes the keyboard, or changes what you're looking at.
- **It shows, and does nothing else.** It can't type, press buttons, run commands, change files or settings,
  or answer a dialog. A tool that could press anything could also approve its own permission requests.
- **Its words look like an agent's:** marked with the session's name, as plain text, so they can't pass for
  Cerebro's own.
- **Places in the project only.** A step with a file elsewhere, or lines that aren't there, is refused, and the
  agent is told which.

**Turned down:** letting an agent work the interface freely, by clicks or by any command's name. It can do
more, but the window would move under your hands, and nothing would keep it from acting as you. More can be
shown later by adding kinds of places.

## The tools

| Tool               | What it does                                                         |
| ------------------ | -------------------------------------------------------------------- |
| `show_walkthrough` | offers one: a title, its steps, and whether it ends with an approval |
| `change_steps`     | changes the steps not yet reached, or adds some                      |
| `what_user_sees`   | the file, lines or diff shown and what's selected, when you ask      |

The third lets you say "what's wrong with this?" without saying what "this" is. It's given the project's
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

1. The server, and `show_walkthrough` with files and words. Enough to try with real sessions.
2. Diffs as places, Ask about this…, and walkthroughs kept.
3. Plans with their approval, cards as places, `change_steps` and `what_user_sees`.

## For Ido

1. **Does the agent offer and you press Next, or may it move the window by itself?** **You press Next.** If you
   want it hands-free, a "Follow" button could let it lead until you touch something, as a later step.
2. **Where do the words go: beside the code, or in a bar at the bottom?** **Beside it,** at the step's lines,
   where review notes already are. A bar is further from what it's about.
3. **Before or after the lead session?** **Before:** it's of use with one session, every day, and builds the
   server that the lead session needs.
4. **Only when you ask, to start with?** **Yes.**
