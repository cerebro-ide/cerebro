# Agent Changes by session: a design

**Approved by Ido (2026-12-22),** as recommended, and built: the decision "Agent turns" says how, and
what came out otherwise. Claude's design for phase 2's second piece (`docs/phase-2-proposal.md`).

Agent Changes lists every turn in the worktree in one row of time, whichever session it was. To judge
an agent's work, you want one session's work, as one diff; and when a turn went wrong, a way to undo
it.

## The window

```
▾ Fix the promo code order            3 files, 2 turns
  ▾ All changes                                3 files
      ☑ checkout.ts            src
      ☐ promo.ts               src
      ☐ promo.test.ts          test
  ▸ Add a case for a code that has expired     1 file
  ▸ Fix the promo code order                   2 files
▸ Update the README                    1 file, 1 turn
▸ Earlier turns                               12 turns
```

- **Turns are under their session,** named as its tab is, the last active first. The session whose tab
  is active opens by itself.
- **All changes** is the session's work as one: every file its turns changed, each from before the
  first of them that did to the file as it is. A double click opens the diff, whose right side is the
  file: edited there, and review notes left on it.
- **Earlier turns** are those recorded before this, which don't say whose they are.

## Rolling back

**Roll Back…** on a turn, or on files in one, puts back what the turn changed, after asking.

- Later work elsewhere in the same files stays. Where a later change is in the way, on the turn's own
  lines or within three of them, it says in which files, and changes nothing at all.
- It's in Local History, so it can be undone there.
- **Measured** (git 2.43, `git apply` of the turn's reversed patch, in a throwaway repository): it kept
  a change elsewhere in a file; it refused, with every file untouched, a change on the same line, one
  two lines away, a new file edited since, and a deleted file made again.
- The agent isn't told. It may read a file again and wonder: a review note or a prompt can say so.

## Reviewed marks

The checkbox before a file in All changes says you've read it. It clears by itself when the file changes
again. It's kept with the worktree, as review notes are, and has nothing to do with git.

## What it can't tell

A snapshot is of the whole worktree. When two sessions, or you and one, change the same file at the same
time, a turn's diff has both. Sessions in worktrees of their own don't meet this.

## Left out

Rolling back a whole session at once, and committing only a session's files. Each can come later if it's
missed.

## Built in this order

1. Turns that know their session, and the window by session.
2. All changes, with its marks.
3. Roll Back.

## For Ido

1. All sessions with the active one open, or only the active session's turns? **All:** a finished
   session's work is what's most often reviewed.
2. Does All changes compare with the file as it is, your own edits included, or with the end of the
   session's last turn? **As it is:** it's what you'd commit, and it can be edited and noted there.
3. Reviewed marks as checkboxes, though the Commit window's mean something else? **Yes:** GitHub's
   "Viewed" is one too.
