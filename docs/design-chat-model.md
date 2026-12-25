# Changing the model from Chat: a proposal

**Not approved, nothing built.** Claude's proposal (2026-12-25). It would change what the decision
"Agent sessions" says of the model and the effort, "kept so (Ido, 2026-12-25)".

Ido pressed the model's name under Chat's field, and Claude was sent "agents changesagents
changesagents changesagents changes/model". Ido: it "isn't friendly".

## What happens now

The button types `/model` and Enter in the session's terminal, and shows the terminal, where Claude
Code's list is.

- **It's a bug when something is typed there already.** Nothing looks at the terminal's prompt first
  (`sendPrompt`, `terminals.tsx`), so `/model` is added to the unsent text, and Enter sends it all to
  Claude as a prompt. How that text came to be there four times isn't known.
- **Others do the same:** the effort's button, a prompt sent from Chat, and review notes all go through
  `sendPrompt`. A session's rename doesn't: it waits for an empty prompt.
- **Even when it works, it takes you out of Chat,** and leaves you in the terminal afterwards.

## 1. Never send over unsent text

Before anything is sent to a running session, its prompt is checked, as a rename does. If it isn't
empty, nothing is sent, and a dialog says so: "There's unsent text in this session's terminal", with
Show Terminal. What was written in Chat, or the notes, stay where they are.

This is a fix on its own, whatever is chosen below.

## 2. The list opens over Chat

The button opens a small popup above it with Claude Code's own list in it: the session's terminal,
shown there for as long as the list is open. Choosing a model, or Escape, closes it, and Chat is still
there with its draft.

- **Why Claude Code's own list:** it alone knows the account's models, and can change the model for this
  session only.
- **To be measured first:** how the popup can tell the list has closed (a hook tells a switched model,
  not Escape or the effort), and what the terminal does when drawn that small.

Not proposed:

- **A list of Cerebro's own that types `/model <name>`:** by Claude Code's documentation, that also
  changes the default for every new session.
- **Restarting the session with `--model`:** it's for that session only, but it would stop what's
  running.

## For Ido

1. Build the first part by itself, soon? **Yes:** it sends Claude things nobody meant to send.
2. Is the popup right, or is the terminal enough once the first part is in? **The popup.**
