// Dates as IntelliJ shows them.

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

const clock = (time: number) =>
  new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** A recent day's name; none for an older one. */
function dayName(time: number, now: number): 'Today' | 'Yesterday' | undefined {
  const date = new Date(time);
  const today = new Date(now);
  if (sameDay(date, today)) return 'Today';
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  return sameDay(date, yesterday) ? 'Yesterday' : undefined;
}

/** IntelliJ's `DateFormatUtil.formatPrettyDate`: Today, Yesterday, else the date. */
export function formatPrettyDate(time: number, now = Date.now()): string {
  return dayName(time, now) ?? new Date(time).toLocaleDateString(undefined, { dateStyle: 'short' });
}

/**
 * A commit's date as IntelliJ shows it (`DateFormatUtil.formatPrettyDateTime`: the Log's, File
 * Revisions'): today's and yesterday's by name, with the time.
 */
export function formatCommitDate(time: number, now = Date.now()): string {
  const day = dayName(time, now);
  return day === undefined
    ? new Date(time).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
    : `${day} ${clock(time)}`;
}

/** A date where there's little room: today's as the time, else the day. */
export function formatBriefDate(time: number, now = Date.now()): string {
  return dayName(time, now) === 'Today' ? clock(time) : formatPrettyDate(time, now);
}
