/** Dates and durations as History and the year in review show them. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const thisYear = () => new Date().getFullYear();

/** A finish date the owner typed is a calendar day, not midnight UTC. */
function toDate(at: string): Date {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(at);
  return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(at);
}

/** "3 Dec", with the year only when it isn't this one. */
export function shortDate(at: string, withYear = toDate(at).getFullYear() !== thisYear()): string {
  const d = toDate(at);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${withYear ? ` ${d.getFullYear()}` : ""}`;
}

/**
 * When the hours were played, as far as the syncs know: between the sync
 * before and the one that saw them. "Between 3 and 10 Dec" drops the first
 * month when both share it.
 */
export function periodLabel(from: string | null, to: string): string {
  if (!from) return `seen ${shortDate(to)}`;
  const a = toDate(from);
  const b = toDate(to);
  if (a.toDateString() === b.toDateString()) return `on ${shortDate(to)}`;
  const sameYear = a.getFullYear() === b.getFullYear();
  const start =
    sameYear && a.getMonth() === b.getMonth()
      ? String(a.getDate())
      : shortDate(from, !sameYear || a.getFullYear() !== thisYear());
  return `between ${start} and ${shortDate(to)}`;
}

/** "2.5h", or minutes under an hour so 20 minutes doesn't read as 0.3h. */
export function duration(minutes: number): string {
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 6) / 10}h`;
}
