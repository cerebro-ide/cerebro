# Review notes: a design

**Not approved yet, and nothing is built.** Claude's design (2026-12-22) for phase 2's first piece
(`docs/phase-2-proposal.md`), for Ido to change. Orca's Annotate AI Diff is the inspiration (its docs,
read 2026-12-22, not tried).

Reading an agent's work, you leave notes on its lines. When you're done, they go to the agent as one
prompt. As it works through them, you see which lines have changed, and resolve each note.

## Leaving a note

- **From the gutter:** a **+** shows on the line under the pointer. A press opens a field under the
  line; with lines selected, the note is on them all.
- **From the keyboard:** Add Review Note, Ctrl+Alt+C (Cmd+Alt+C on macOS), on the caret's line or the
  selection. Cerebro has nothing on it now.
- Enter adds it, Shift+Enter breaks the line, Escape drops it.
- **Where:** in the editor, and in a diff's newer side: the working tree's, an agent's turn's, a
  commit's. A line that was removed can be noted too, on the older side.

A note shows as a card under its lines, with Edit and Delete, and folds to its icon in the gutter.

## The Review window

A tool window on the left, after Agent Changes: the active worktree's notes, by file, with their lines.
A double click or Enter goes to one. Below them, a field for something about it all, and **Send**, with
the session it goes to.

- **Which session:** the one whose tab is active, else the last active in this worktree. The list next
  to Send has the others, and New Session.
- One that isn't running is resumed first. One that's working gets the notes too: whether Claude Code
  then keeps them for after its turn is to be measured before this is built.

## What the agent gets

One prompt, each note with its place and the lines it's on, so it's clear even if they've moved:

```
Please address these review notes.

1. src/checkout.ts, lines 14-15:
> const discount = applyPromo(cart.code, subtotal);
> const tax = resolveRegionalTax(region, subtotal);
This runs before the tax is worked out, so EU orders get the wrong total.

2. test/promo.test.ts, line 40:
> it('refuses an unknown code', () => {
Add a case for a code that has expired.
```

## After it's sent

- A sent note moves under "Sent to" its session, and stays on its lines.
- **"Changed since"** shows once its lines differ from what was sent: a place to look, not a claim that
  it's fixed.
- **Resolve** puts it away. **Send Again** makes it one to send, to be reworded first if wanted.

## Kept

Per worktree, in the app's data, as bookmarks are: not in the repository, and seen by nobody else. A
note moves with its lines as the file's edited. When its lines are gone, it stays in the window, marked
"lines removed", with the lines as they were.

## Built in this order

1. Notes in the editor and in a working tree's diff, the window, and sending.
2. Sent notes: changed since, resolve, send again.
3. Notes in an agent's turn's diff and a commit's, removed lines too.

## Left out

Replies from the agent under a note (it answers in its session), notes shared with other people, and
GitHub's review comments.

## For Ido

1. Do notes show as cards between the lines, as in the mock-up, or only as icons that open one?
2. Does Enter add a note, as in Chat, or break the line, with Ctrl+Enter to add?
3. Is the Review window its own, or a part of Agent Changes?
