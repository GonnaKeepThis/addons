/** "just now", "5 min ago", "3 h ago", "2 days ago", "3 weeks ago", "4 months ago". */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  const unit = (n: number, one: string, many = `${one}s`) => `${Math.floor(n)} ${Math.floor(n) === 1 ? one : many} ago`;
  if (s < 3600) return unit(s / 60, "min", "min");
  if (s < 86400) return unit(s / 3600, "h", "h");
  if (s < 14 * 86400) return unit(s / 86400, "day");
  if (s < 60 * 86400) return unit(s / (7 * 86400), "week");
  if (s < 365 * 86400) return unit(s / (30 * 86400), "month");
  return unit(s / (365 * 86400), "year");
}

/**
 * A date in the browser's language with the month named ("20 Nov 2026",
 * "Nov 20, 2026"): never the all-number form, whose order differs by country.
 */
export function formatDate(at: string | number | Date): string {
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The same with the time of day. */
export function formatDateTime(at: string | number | Date): string {
  return new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "10 Dec" this year, "10 Dec 2025" before: a day without a year never reads as this year by mistake. */
export function shortDay(at: string | number | Date, now = new Date()): string {
  const d = new Date(at);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}
