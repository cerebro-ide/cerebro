# Every session there has been: a design

**Approved by Ido (2026-12-23), and built** (decision "Session History"). Claude's design for phase 2's fifth piece
(`docs/phase-2-proposal.md`).

Agent Sessions lists the sessions started in Cerebro. Those started in a terminal aren't there, and
there's no way to find the one where something was discussed three weeks ago. Claude Code keeps them all
on disk, so Cerebro can list them, search them and open them.

## What it looks like

A popup, as Search Everywhere's, from Agent Sessions' toolbar and Find Action ("Session History"):

```
🔍 promo code                                  ☑ This project only
  Fix the promo code order       cerebro   main            today, 14:02
      …the promo code is applied before the discount, so…
  Checkout: look into rounding   shop      fix/rounding    3 Dec
      …unless there's a promo code, where it rounds twice…
```

- **Nothing typed:** the sessions, the last active first. Each has its name, project, branch and when.
- **Typed:** those whose name, prompts or answers have it, with the line it's in.
- **Enter** opens the session's tab, on its Chat, at that message. Nothing is started: its Terminal
  resumes it when it's shown, or a prompt is sent.
- A session opened this way joins Agent Sessions. Others are never added by themselves.

## Reading them

- Its name is the one Claude Code gave it, else its first prompt.
- Tools' output isn't searched, only what was said: a session that read a file isn't about it.
- Cerebro only reads these files. Deleting a session isn't offered.

## Measured

On one machine (2026-12-22, 47 sessions, 801 MB, one of them 727 MB):

- Listing them took 6 ms, and finding the first prompt of each in its first 64 KB took 48 ms (46 of 47;
  the other needs reading further).
- ripgrep, which Cerebro has, searched all of them in 0.22 to 0.25 s, 0.74 s the first time. It searches
  everything, tools' output too: what it finds has to be read to know who said it, which wasn't measured.

The files aren't a documented format (a claim), as with Chat today: a change in Claude Code can break it.

## Approved as recommended

1. A popup, or a part of the Agent Sessions window? **A popup:** the window stays your own list, in your
   groups.
2. This project's sessions first, or all? **This project's,** with the checkbox to see all.
3. Search what was said, or names and prompts alone? **What was said:** it's what you remember of it.
4. A session of a project that isn't open: open the project? **Yes,** in its own window, as opening it from
   Recent Projects does.
