# Who wrote each line: a design

**Approved by Ido as recommended (2026-12-23), and built** (decision "Who wrote each line"). Claude's design for phase 2's sixth piece
(`docs/phase-2-proposal.md`).

Annotate with Git Blame says who committed a line. When agents write most of the code, that's you, on every
line. What you want to know is which prompt it came from.

## What it looks like

In the annotations, a line an agent's turn wrote has the session's icon and name instead of the author:

```
 3 Dec  iMoses                 │ export function total(cart: Cart) {
 today  ✳ Fix the promo code   │   const promo = cart.promo ?? 0;
 today  ✳ Fix the promo code   │   return round(sum(cart.items) - promo);
 today  You                    │ }
```

- **Hovering** shows the prompt, the session, when, and the commit once there is one.
- **A click** shows the turn in Agent Changes. The menu has Open Session, at that prompt.
- **"You"** is a line changed outside a turn and not committed: yours, or another program's.
- It's in the annotations Cerebro has: nothing new to open.

## How it's known

Each turn has a snapshot of the files before it and after it. A line first seen in a turn's second
snapshot was written in that turn; one first seen in its first was written before it.

**Measured** (git 2.43, a made-up repository): `git blame` can be given the snapshots as the history to
follow (`-S`). With 300 turns and edits of the user's between them, on a file of 5,300 lines, every line
was given to the right one, in 0.65 s. The annotations can show git's authors first and the turns' as they
come.

## What it can't tell

- **Only turns made in Cerebro,** in this worktree, on this machine. A line from another worktree, or
  pulled, has git's author. Snapshots don't travel with the repository.
- **Two at once:** a line changed by you, or another session, during a turn is the turn's.
- **After a rebase or a checkout** between turns, lines that came with it are first seen in the next
  turn's first snapshot: they're given git's author, as they're in a commit. Not measured.

## Approved as recommended

1. The session's name in the author's place, or both? **In its place:** the committer is in the hover.
2. In the code vision above functions too ("iMoses +1")? **Later:** the annotations show whether it's
   right first.
3. Should a commit carry it (a trailer naming the session), so it travels? **No:** it would put prompts'
   names in the repository's history. It can be asked for by itself.
