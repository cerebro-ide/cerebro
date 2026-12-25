# The board: a design

**Being built** (Ido, 2026-12-25: "yes", with the recommended answers to the questions at the end; open
to change). Phase 2's fourth piece (`docs/phase-2-proposal.md`), from Ido's first brainstorm: "managing a
kanban board for agents". How it's built is in the decision "The board".

## What a card is

**A task for an agent:** a title, and what's to be done, as you'd write it in a prompt. It exists before
any session does; that's what Agent Sessions can't hold today.

Once started, the card has its session, and through it everything Cerebro knows already: whether it's
working or asking, the worktree and branch it's in, its changes, and its review notes.

## The columns

| Column          | A card is there when                        | It gets there           |
| --------------- | ------------------------------------------- | ----------------------- |
| **To do**       | it has no session                           | you write it            |
| **In progress** | its session works, or needs you             | you start it            |
| **In review**   | its session finished, and you haven't said  | by itself               |
| **Done**        | you're satisfied                            | you say so              |

- **Starting** a card opens a new session with its text as the first prompt. The session makes its own
  worktree if it wants one ("the session should create the worktree, not us").
- **Sending review notes,** or another prompt, moves it back to In progress by itself.
- A card that needs you is marked, and is first in its column.
- Cards are dragged within a column for their order, and from To do to In progress to start them.

## Where it is

An editor tab, wide, for the project, opened from Agent Sessions. The window beside the editor stays as
it is.

```
 To do                In progress              In review               Done
 ┌──────────────┐     ┌──────────────────┐     ┌─────────────────┐     ┌───────────┐
 │ Retry on 503 │     │ ● Promo codes    │     │ README          │     │ Rounding  │
 └──────────────┘     │ Wants to run:    │     │ 2 files         │     └───────────┘
                      │ npm test         │     └─────────────────┘
                      └──────────────────┘
```

## Left out, to start with

Columns of your own, people, due dates, cards from GitHub or Linear, starting cards by themselves, and
agents making cards.

## The questions, with the answers it's built with

1. Is a card a task, which may not have a session yet? **Yes:** otherwise it's Agent Sessions, grouped by
   status, which exists.
2. Does every session have a card? **No:** only those started from one, or put on the board.
3. Who moves cards? **Their session's state,** but for Done, which is yours alone.
4. Are cards kept in the repository, for others, or on this machine? **On this machine:** as sessions
   are.
5. Does Done do anything (end the session, remove its worktree)? **Ends the session,** nothing else.
   A worktree may hold work.
