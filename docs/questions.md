# Questions for Ido

Claude's list, so work goes on without waiting (Ido, 2026-12-22: "Pile the list of decisions and
questions you want me to answer and move on"). Answer any, in any order; each has what Claude
recommends. One that's answered goes from here to where it belongs.

## To decide

1. **Several files' diffs from several turns.** Show Diff on files of several turns goes through the
   first one's turn's alone, as a diff window shows one range. Going through all needs each file in the
   chain to carry its range: about 15 places change (backlog, "Several rows selected in a tree").
   **Recommended: no,** now that All changes shows a session's files as one.
2. **A popup that holds controls,** and the context's breakdown in Chat with it (backlog).
   **Recommended: wait** until something needs it.
3. **Scripts changed on disk, for bash-language-server:** a special case (backlog).
   **Recommended: no.**
4. **Group by Directory in the branches popup** (backlog): the popup built as a tree.
   **Recommended: no,** the branches pane has it.
5. **"External files"** in the project tree (backlog, the first item under "To fix soon"): IntelliJ's
   External Libraries, or files opened from outside the project? **Recommended: files opened from
   outside,** as libraries are reached by Go to Definition.
6. **Reporting the HTML heading bug to Lezer** (backlog, "Known gaps"): it's public, under your name.
   **Recommended: yes;** the text can be drafted for you first.

7. **How long an agent's turns are kept:** for good, for now. 200 turns of 3 files each took 10 MB in a copy of
    this repository, 2.7 MB with the repository itself once git packed them, and list in 7 ms (measured
    2026-12-22). **Recommended: leave them,** as a turn is what undoes an agent's work.
8. **The model and the effort from Chat** (#553): clicked, they open Claude Code's own lists in the
    session's terminal, not a list in Chat as the design has it. Typed instead, either would change the
    default of every new session, and only Claude Code's lists know your account's models.
    **Recommended: keep it so.**

## Designs to approve, or correct

It ends with its own questions, with a recommendation for each.

1. **The board:** `docs/design-board.md`. The least certain of them: to talk over.

## To do on your machine

1. **Claude on Windows:** to try the fix whole, Claude Code has to be installed and signed in on
   Windows.
2. **Started from the Dock on a Mac:** the app takes its environment from your shell (#553), so `claude`
   is found; not tried on a Mac.
3. **The system's notifications** (#570): none has been seen on screen yet, on any system. On a Mac
   they may need a signed app (Electron's docs), which there isn't: to try there first.
