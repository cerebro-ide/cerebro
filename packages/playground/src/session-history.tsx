// Session History (docs/design-session-history.md): every Claude Code session there has been, in
// Cerebro or not, found by its name and by what was said in it, in a popup as Search Everywhere's.
// One chosen opens on its Chat, at the message found, in its project, and joins its Agent Sessions;
// nothing starts until its terminal shows or a prompt is sent.

import { effect, signal } from '@cerebro-ide/reactive';
import { openPicker, type PickerItem } from '@cerebro-ide/ui-popup';
import { agentSessions, type Session } from './agents.js';
import { showChat } from './chat.js';
import { formatCommitDate } from './dates.js';
import { activeProject, projectHolding, projects, type ProjectState } from './environments.js';
import { SEARCH_DELAY } from './find.js';
import { openProject } from './projects.js';

/** A session there has been, as the host finds it. */
interface PastSession {
  id: string;
  name: string;
  cwd: string;
  branch?: string;
  time: number;
  /** The first message with what was searched for, and the line it's in. */
  said?: { id: string; text: string };
}

/** A project of the window's, once it's there: one being opened takes a moment. */
async function projectAt(path: string): Promise<ProjectState> {
  let wait: { dispose: () => void } | undefined;
  const found = await new Promise<ProjectState>((resolve) => {
    wait = effect(() => {
      const project = projects.get().find((p) => p.path === path);
      if (project) resolve(project);
      return undefined;
    });
  });
  wait?.dispose();
  return found;
}

/**
 * Shows a session there has been in a project of this window's, on its Chat, at a message if given:
 * the project's from then on. `go` shows its tab.
 */
export async function showPast(
  project: string,
  id: string,
  message: string | undefined,
  go: (id: string) => void,
): Promise<void> {
  const { path, host } = await projectAt(project);
  const session = (await host?.request('sessions.adopt', { id })) as Session | null | undefined;
  // Its transcript deleted since.
  if (!session) return;
  agentSessions.set(id, { ...session, project: path });
  showChat(id, message);
  go(id);
}

/** Opens a session found: in this window if its project is, else in its project's, opened first. */
async function openPast({ id, cwd, said }: PastSession, go: (id: string) => void): Promise<void> {
  // The popup's for a project's window.
  const active = activeProject() as ProjectState;
  const here = projectHolding(cwd)?.path;
  const path =
    here ?? ((await active.host?.request('sessions.project', { folder: cwd })) as string | null);
  // Its folder gone, it can still be read: in the active project.
  if (here !== undefined || path === null) await showPast(here ?? active.path, id, said?.id, go);
  else {
    await openProject(path);
    await window.cerebro?.sessions.show(path, id, { message: said?.id });
  }
}

/** Opens Session History; `go` shows a session's tab. */
export async function sessionHistory(go: (id: string) => void): Promise<void> {
  const project = activeProject() as ProjectState;
  const found = signal<readonly PastSession[]>([]);
  const here = signal(true);
  let query = '';
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const search = async () => {
    const asked = ++latest;
    const within = project.worktrees.peek().map((w) => w.id);
    try {
      const sessions = await project.host?.request('sessions.history', {
        query,
        ...(here.peek() ? { within } : {}),
      });
      // What was found stays until then: only the latest answer counts.
      if (asked === latest) found.set((sessions ?? []) as PastSession[]);
    } catch (error) {
      console.error('Searching the sessions failed', error);
    }
  };
  void search();
  const chosen = await openPicker<PickerItem & { session: PastSession }>({
    label: 'Session History',
    placeholder: 'Search what was said',
    position: 'top',
    width: 800,
    empty: 'No sessions found',
    options: () => (
      <label
        class="playground-recent__edited"
        // Keeps the focus in the popup.
        on:mousedown={(event) => {
          event.preventDefault();
        }}
      >
        <input
          type="checkbox"
          tabIndex={-1}
          checked={() => here.get()}
          on:change={() => {
            here.set(!here.peek());
            void search();
          }}
        />
        This project only
      </label>
    ),
    items: () =>
      found.get().map((session) => {
        const { name, cwd, branch, time, said } = session;
        const folder = projectHolding(cwd)?.name ?? cwd.replace(/^.*\//, '');
        return {
          label: name,
          detail: branch === undefined ? folder : `${folder} · ${branch}`,
          shortcut: formatCommitDate(time),
          ...(said ? { body: () => <div class="playground-history__said">{said.text}</div> } : {}),
          session,
        };
      }),
    onQueryChange: (typed) => {
      query = typed;
      clearTimeout(timer);
      timer = setTimeout(() => void search(), SEARCH_DELAY);
    },
  }).result;
  clearTimeout(timer);
  if (chosen) await openPast(chosen.session, go);
}
