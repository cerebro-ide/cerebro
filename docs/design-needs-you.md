# Knowing what needs you: a design

**Approved by Ido (2026-12-22)** as recommended below. The list is built; the notifications come next.
Claude's design for phase 2's third piece (`docs/phase-2-proposal.md`).

The status bar says "1 needs input". It doesn't say which session, nor what it asks; and with Cerebro
behind another window, nothing does.

## The list behind the widget

A click on the status bar's widget opens a popup of the sessions in every open project:

```
Needs you
  ● Fix the promo code order      cerebro     Wants to run: npm test
Working
  ◌ Update the README             cerebro     Editing README.md
Finished
  ✓ Look into the slow start      homelab     The index is read twice at start.
```

- Those waiting for you come first, the longest wait at the top. Then those working, then those that
  finished and you haven't looked at since.
- Each has its project and one line: what it asks, what it's doing, or the start of its last answer.
- Enter or a click goes to its tab, in its project's window. Typing narrows the list, as in the other
  popups.

## System notifications

When Cerebro isn't the window in use, the system tells you:

- **A session needs you:** its name, and what it asks. At once: a session's question is known as it's
  asked (56 ms after, measured on Claude Code 2.1.355), not six seconds later.
- **A session finished:** its name, and the start of its answer.
- A click brings its project's window forward, on its tab.
- A setting for each, both on to start with.

Not told: a turn's end while its background tasks still run, a subagent's, or a session whose tab is in
front of you.

## Built in this order

1. The list.
2. The notifications and their settings.

## To measure first

Notifications from an app that isn't installed: on Windows they need the app's id, on macOS a signed app
may be needed (both claims, from memory). Where one can't show, the setting says so.

## For Ido

1. Is "finished, not looked at yet" worth its place, or only those that need you and those working?
   **Worth it:** it's what tells you a result is waiting.
2. Should a finished session notify, or only one that needs you? **Both,** each with its setting.
3. Can the permission be answered from the list, without going to the session? **Not at first:** it goes
   there. What's asked has to be read whole before it's allowed.
