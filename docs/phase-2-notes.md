# Ido's notes on phase 2 (2026-12-28)

**Written down to come back to. None of it is approved to build** (Ido: "I would like you to write it
down, but let's not get to it right away"). Each note has Ido's words, what's in the code today (read at
`ac03bab6`, not measured), and what's still to decide. "Claude's" marks a reading or a recommendation.

## The manager

### 1. A manager agent for each project

> "each project has its own manager agent, which is basically controlling Cerebro. It's the only one who
> has access to the MCP actions, as in to change how things look like, or what's active or what's open in
> Cerebro GUI. And it would also be in charge of all of the sub-agents coming from the board or from
> creating new sessions, etc. There will be some sort of a communication that can go between the main
> agent and the sub-agents."

- **It takes the place of two designs:** the lead session (`design-lead-session.md`, part 2) and
  walkthroughs offered by any agent (`design-walkthrough.md`). Both are to be rewritten as one. "Full control
  by default" (Ido, 2026-12-25) is now the manager's alone.
- **Claude's recommendations:**
  - sub-agents get no tools: hooks already tell Cerebro when one finishes or asks, and the manager's messages
    reach them as prompts;
  - the manager is woken when a sub-agent finishes or is stuck, not in between, as each time spends usage.
- **To decide:**
  1. Who answers a sub-agent's permission request? **Recommended: Ido,** with the manager explaining it.
     Kinds the manager may approve could come later.
  2. May the manager start sub-agents by itself? **Recommended: yes,** up to a number Ido sets.

### 2. Several projects on one repository

> "you can define multiple projects on the same repository, and we'll get to that later"

- **Today** a project is a repository's folder, and its sessions and cards are kept by it.
- **Claude's recommendation:** give a project an identity of its own before the manager is built, so the
  manager, its sessions and its cards needn't be moved later.

### 3. Instructions and commands, for the manager and for sub-agents

> "to define commands per the main agent and per the sub agents, instructions of how to work and things
> like that, in order to make Cerebro an actual tool, like a useful one"

- **To decide:** what a command is here (Claude's reading: a prompt with a name, run from the board or a
  session); whether they're kept in the repository, for others too, or on this machine; and how they sit
  beside `CLAUDE.md` and Claude Code's own skills, which every session reads already.

## The board

### 4. Which session takes a card

> "in the board we should be able to define whether a new session agent takes it or an old one"

- **Today** starting a card always opens a new session.

### 5. Jira

> "I'm also wondering if we need a Jira integration in order to improve on that. I'm not entirely sure if
> it should replace the board that you have, but probably to be able to open Jira tickets and drag them
> into the board."

- **Today** cards from other trackers are left out of `design-board.md`.
- **Claude's reading:** the board stays, and a ticket dragged in becomes a card linked to it.
- **To decide:** whether anything goes back to Jira (a status, a comment).

## GitHub and Review

### 6. What the Review window is for

> "The review panel, also something there doesn't work as expected. It seems that review is always active.
> And technically reviewing through what? Is it for an agent or part of GitHub integration? It's not very
> clear what's going on there."

- **Today it's for agents,** and has nothing to do with GitHub: notes left on lines of code, sent together
  to a session as one prompt (decision "Review notes").
- **Why it seems always active** (Claude's reading, to check with Ido): there's no review to start or
  finish. The "+" that adds a note shows beside the line under the pointer in every file, whether or not
  anything is being reviewed; the window's button is always there; and sent notes stay listed until each is
  resolved.
- **To decide with 7.**

### 7. A GitHub integration, with its reviews

> "I think we should probably create a GitHub integration as a plugin or something like that, and then have
> some sort of feature like integrating into GitHub review and doing it through there instead of the
> detached thing"

- **Today** there's only Open on GitHub and copying a link to it; Cerebro has no GitHub account.
- **To decide:** do notes to an agent go away, or become the other place a review can be sent? An agent's
  work often has no pull request yet, so **recommended: one review, sent either to its agent or to
  GitHub.** And whether the plugin API is enough for it as it is, which hasn't been looked at.

## The window

### 8. Agent Sessions and Agent Changes, twice the same

> "We still have the duplications of agent sessions and agent changes, which we need to resolve."

- **Already proposed,** not approved: a session's changes in its own tab, in place of the Agent Changes
  window (`design-session-changes.md` and `ui-review.md`, item 1; both on the branch `feat/board`, not on
  `main` yet).

### 9. Chat

> "The chat part of the session visualization is not working amazingly. It requires much improvements."

- **To find out from Ido:** what gets in the way most. `ui-review.md`, items 2 to 4, has three remarks on it
  already.

### 10. The Settings icon

> "Settings, for some reason, uses something that looks like a sun icon."

- **Why:** the toolbar's button and the Settings command draw the `services` icon, a circle with rays
  (`main.tsx`, `commands.ts`; `find-setting.ts` and `changes.tsx` use it too). There is a gear, `settings`
  in `icons.tsx`, which the Git Log, Branches and diffs use.

### 11. The Database and Services windows

> "placeholders like the database and services panels should also be gone"

- **Today** both are registered in `main.tsx` with nothing built behind them. They'd be removed.

### 12. Settings: global or for a project

> "settings don't need to be applied per workspace. [...] I think globally or per project is enough."

- **Today** there are three levels, `global`, `repo` and `worktree`, the worktree's winning
  (`packages/settings/src/settings.ts`).
- **Claude's reading:** "workspace" is the worktree's level, which goes. Values saved there would stop
  applying. Open tabs and the layout aren't settings, and stay as they are.

### 13. Worktrees and branches in one menu

> "in regards to the top toolbar, it seems to me like we could probably merge branches and work trees into
> a single menu in order to make it less verbose and too noisy"

- **Today** they're two buttons, each with its own popup.
- **Claude's recommendation:** one button, and in its menu worktrees apart from branches: choosing a worktree
  moves you there, while checking out a branch changes the files under any agent at work. A branch that's
  open in another worktree takes you to it.
