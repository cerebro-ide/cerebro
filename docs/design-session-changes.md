# A session's changes in its tab: a proposal

**Not approved, nothing built.** Claude's proposal (2026-12-25), item 1 of `docs/ui-review.md`. It would replace
`docs/design-agent-changes.md`'s window, and keep what's under it: the snapshots, All changes, the
reviewed marks and Roll Back.

Ido: "The idea of agents changes as a separate panel is not working and should be rethought. maybe it
should be part of the chat agent view [...] it's nice to have a log but this isn't something people are
likely to want exposed all the time, but only for inspection."

## What's wrong with the panel

- **It repeats Agent Sessions.** Both are trees of sessions with their prompts under them; one opens the
  conversation, the other the files. The same session is looked for twice.
- **It mixes two questions.** "What did this session do, and is it good?" is asked every day; "what did
  its fourth turn do?" now and then. The log of turns takes most of the panel.

## Changes, a view of the session's tab

A third button beside Terminal and Chat:

```
[agent] Fix promo code order            Terminal | Chat | Changes
──────────────────────────────────────────────────────────────────
All turns ▾                               1 of 3 files reviewed
 ☑ checkout.ts      (folded)
 ☐ promo.ts         …its diff…
 ☐ promo.test.ts    …its diff…
```

- **It's Show All Diffs' page,** which the board already opens for a card: every file the session
  changed, from before it to as it is now, read down one page, with the reviewed marks and review
  notes.
- **The log is behind "All turns ▾":** each turn's prompt, when it ended and how many files it changed.
  Choosing one shows its diff alone, with Roll Back….
- **Not in Chat alone:** a tab starts in Terminal, and whoever stays there would never see it.

## Elsewhere

- **Chat** has one quiet line after a turn that changed files, "3 files changed". A click opens Changes
  on that turn.
- **Agent Sessions** stays, the only panel. A session's menu gets Show Changes.
- **The annotations:** a click on an agent's line opens its turn in Changes, not in the panel.
- **The board's** changes link opens the session's tab on Changes.
- **The Agent Changes window goes.**

## To take care of

- **Looking mustn't start Claude.** A session's tab resumes it as it opens. Opened on Changes, it would
  wait until Terminal is shown or a prompt is sent.
- **Which prompt a turn answers.** A turn keeps its prompt's first 200 characters and when it ended, not
  which message it was. Turns kept so far would be matched by time; new ones would keep the message's
  id, if the hooks give it (to be checked).
- **A session that moved to another worktree** has turns in each, as they're kept by worktree. Changes
  would show the worktree it's in now, and the menu would list the others' turns under their names.

- **What uses the panel now:** Roll Back, Show All Diffs, the reviewed marks, the annotations' click
  (`showTurn`), and notes left on a turn's diff. The end-to-end tests of these go through the panel
  (`agent.test.ts`), and would go through Changes.

## What would be lost

- One list of every session's turns in a worktree.
- Earlier turns, those from before 2026-12-22, which don't say whose they are. Their snapshots stay in
  git, with nothing showing them.

## For Ido

1. Is Changes a view of the tab, or a tab of its own? **A view:** all of a session is in one place. The
   cost is that Chat and the diff can't be seen side by side.
2. Can Earlier turns go? **Yes.**
