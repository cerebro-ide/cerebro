// What needs you (docs/design-needs-you.md): the sessions at work in every open project, those of
// other windows too, counted in the status bar and listed in a popup over it: the ones waiting for
// you first, then those working, then those that finished and weren't looked at since. Each window
// tells the others of its own sessions, through the main process.

import { computed, effect, signal } from '@cerebro-ide/reactive';
import { fuzzyFilter, openPicker, type PickerHandle } from '@cerebro-ide/ui-popup';
import { agentLabels, agentSessions, type AgentState, type Session } from './agents.js';
import type { SessionAtWork } from './bridge.js';
import { projects } from './environments.js';
import { notificationsOf } from './notifications.js';
import { sessionTab, unseen } from './sessions.js';
import { globalSettings } from './settings.js';

const notifications = notificationsOf('sessions');

/** This window's sessions at work. */
const own = computed<SessionAtWork[]>(() =>
  [...agentSessions.values()].flatMap(({ id, project, state, time, since = time, last }) => {
    const open = projects.get().find((p) => p.path === project);
    if (!open || (state === 'done' && !unseen.has(id))) return [];
    const { title: name } = sessionTab(id);
    return [{ id, name, project, projectName: open.name, state, since, ...(last ? { last } : {}) }];
  }),
);

/** The other windows' sessions at work. */
const elsewhere = signal<readonly SessionAtWork[]>([]);

/** Tells the other windows of this one's sessions, hears of theirs, and shows one asked for there. */
export function setupAtWork(
  sessions: NonNullable<Window['cerebro']>['sessions'],
  show: (id: string) => void,
  showPast: (project: string, id: string, message?: string) => void,
): void {
  sessions.onOthers((others) => {
    elsewhere.set(others);
  });
  sessions.onShow((id, project, past) => {
    if (past) showPast(project, id, past.message);
    else show(id);
  });
  effect(() => {
    sessions.tell(own.get());
    return undefined;
  });
}

/** The groups, in order, each with its name, and whether its longest in that state comes first. */
const GROUPS: readonly { state: AgentState; name: string; oldest: boolean }[] = [
  { state: 'waiting', name: 'Needs You', oldest: true },
  { state: 'working', name: 'Working', oldest: false },
  { state: 'done', name: 'Finished', oldest: false },
];

/** The sessions at work in one state, in the order they're listed. */
function inState({ state, oldest }: (typeof GROUPS)[number]): SessionAtWork[] {
  return [...own.get(), ...elsewhere.get()]
    .filter((s) => s.state === state)
    .sort((a, b) => (oldest ? a.since - b.since : b.since - a.since));
}

/** The sessions at work, in words, as the status bar has them; empty if none. */
export function activity(): string {
  const [waiting, working, done] = GROUPS.map((group) => inState(group).length) as [
    number,
    number,
    number,
  ];
  return [
    ...(working === 0 ? [] : [`${String(working)} working`]),
    ...(waiting === 0 ? [] : [`${String(waiting)} ${waiting === 1 ? 'needs' : 'need'} input`]),
    ...(done === 0 ? [] : [`${String(done)} done`]),
  ].join(' · ');
}

/** What a session asks, does, or answered, in a line; its state when nothing says. */
export function lastWords({ state, last }: Pick<SessionAtWork, 'state' | 'last'>): string {
  const { tool, text = '' } = last ?? {};
  // A turn cut short has only what it did last: not its answer.
  if (tool === undefined ? text === '' : state === 'done') return agentLabels[state];
  if (tool === undefined) return text;
  if (state === 'working') return text === '' ? tool : `${tool}: ${text}`;
  if (tool === 'AskUserQuestion' && text !== '') return text;
  if (tool === 'ExitPlanMode') return 'Asks you to approve its plan';
  const wants = tool === 'Bash' || tool === 'PowerShell' ? 'Wants to run' : `Wants to use ${tool}`;
  return text === '' ? wants : `${wants}: ${text}`;
}

/** Whether it was said why the system can't show notifications: once is enough. */
let toldWhyNot = false;

/**
 * Has the system tell that a session needs you, or finished, as the settings say; the app shows it
 * only while none of its windows is in use. A turn's end while its background tasks run isn't told:
 * their end starts another.
 */
export function notifySystem(
  sessions: NonNullable<Window['cerebro']>['sessions'],
  session: Session & { project: string },
): void {
  const { id, project, state, tasks = [] } = session;
  if (state === 'done' && tasks.length > 0) return;
  const setting = state === 'done' ? 'notifications.finished' : 'notifications.needsYou';
  if (globalSettings.get(setting) !== true) return;
  sessions.notify(project, id, sessionTab(id).title, lastWords(session)).catch((error: unknown) => {
    if (toldWhyNot) return;
    toldWhyNot = true;
    notifications.notify({
      title: 'The System Can’t Show Notifications',
      content: (error as Error).message,
    });
  });
}

/** The longest name shown whole, in characters: what the session says needs the room. */
const NAME_LIMIT = 32;

/**
 * The list, over `button` (the status bar's item), or at the top without one; `go` shows the
 * session chosen, in its project's window.
 */
export function showAtWork(
  button: Element | null,
  go: (session: SessionAtWork) => void,
): PickerHandle<unknown> {
  const handle = openPicker({
    label: 'Sessions at Work',
    placeholder: 'Search sessions',
    empty: 'No sessions at work',
    position: button ? { above: button } : 'top',
    width: 720,
    ...(button ? { owner: button } : {}),
    items: (query) =>
      GROUPS.flatMap((group) =>
        fuzzyFilter(
          inState(group).map((session) => {
            const { name, state } = session;
            return {
              label: name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT - 1)}…` : name,
              detail: lastWords(session),
              shortcut: session.projectName,
              group: group.name,
              icon: () => (
                <span
                  class={`playground-agent playground-agent--${state} playground-at-work__dot`}
                  role="img"
                  aria-label={agentLabels[state]}
                />
              ),
              session,
            };
          }),
          query,
        ),
      ),
  });
  void handle.result.then((chosen) => {
    if (chosen) go(chosen.session);
  });
  return handle;
}
