// Date formatting through Intl, so month and weekday names aren't hand-typed.
// The UI copy is English, so the locale is fixed to en-US.

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const monthYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });

/** "2026-12-10T00:00" → "Dec 10"; "" → "" */
export function formatShortDate(value: string): string {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : shortDate.format(d);
}

/** First of a month → "December 2026" */
export function formatMonthYear(d: Date): string {
  return monthYear.format(d);
}

const longDay = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" });

/** Two dates → "December 10 to 12", or "December 30 to January 2"; one date → "December 10" */
export function formatDateSpan(start: string, end: string): string {
  const a = new Date(start), b = new Date(end);
  if (Number.isNaN(a.getTime())) return "";
  if (Number.isNaN(b.getTime()) || a.toDateString() === b.toDateString()) return longDay.format(a);
  return a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()
    ? `${longDay.format(a)} to ${b.getDate()}`
    : `${longDay.format(a)} to ${longDay.format(b)}`;
}
